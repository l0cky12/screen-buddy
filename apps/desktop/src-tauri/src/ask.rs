//! Sends one question to a provider. The frontend builds the request body and
//! reads the reply; the address and the key are added here so neither webview
//! needs network access or ever holds a stored key.

use std::collections::HashMap;
use std::future::Future;
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use reqwest::header::{HeaderMap, HeaderName, HeaderValue, CONTENT_TYPE};
use reqwest::{redirect, Client};
use serde::Serialize;
use tokio::sync::oneshot;

use crate::connection::Provider;
use crate::error::AppError;
use crate::keys::ApiKey;

const TIMEOUT: Duration = Duration::from_secs(60);
const MAX_REPLY_BYTES: usize = 1_000_000;

/// The frontend turns this into a `Response` and applies the same checks as the web app.
#[derive(Debug, Serialize)]
pub struct Reply {
    status: u16,
    body: String,
}

/// Requests in flight, by the id the frontend chose. Dropping or using a sender
/// stops its request.
#[derive(Default)]
pub struct Requests(Mutex<HashMap<String, oneshot::Sender<()>>>);

fn endpoint(provider: Provider) -> &'static str {
    match provider {
        Provider::OpenAi => "https://api.openai.com/v1/responses",
        Provider::Anthropic => "https://api.anthropic.com/v1/messages",
    }
}

fn headers(provider: Provider, key: &ApiKey) -> HeaderMap {
    let secret = |value: String| {
        let mut value = HeaderValue::try_from(value).expect("an ApiKey is printable ASCII");
        value.set_sensitive(true);
        value
    };
    let mut headers =
        HeaderMap::from_iter([(CONTENT_TYPE, HeaderValue::from_static("application/json"))]);
    match provider {
        Provider::OpenAi => {
            headers.insert(
                reqwest::header::AUTHORIZATION,
                secret(format!("Bearer {}", key.reveal())),
            );
        }
        Provider::Anthropic => {
            headers.insert(
                HeaderName::from_static("x-api-key"),
                secret(key.reveal().to_owned()),
            );
            headers.insert(
                HeaderName::from_static("anthropic-version"),
                HeaderValue::from_static("2023-06-01"),
            );
        }
    }
    headers
}

async fn post(url: &str, headers: HeaderMap, body: String) -> Result<Reply, AppError> {
    let unreachable = |_| AppError::Unreachable;
    let mut response = Client::builder()
        .timeout(TIMEOUT)
        // A redirect would carry the key and the screenshot somewhere else.
        .redirect(redirect::Policy::none())
        .build()
        .map_err(unreachable)?
        .post(url)
        .headers(headers)
        .body(body)
        .send()
        .await
        .map_err(unreachable)?;
    let status = response.status().as_u16();
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(unreachable)? {
        if bytes.len() + chunk.len() > MAX_REPLY_BYTES {
            return Err(AppError::ReplyTooLarge);
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(Reply {
        status,
        body: String::from_utf8_lossy(&bytes).into_owned(),
    })
}

impl Requests {
    fn running(&self) -> MutexGuard<'_, HashMap<String, oneshot::Sender<()>>> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub async fn send(
        &self,
        id: String,
        provider: Provider,
        key: &ApiKey,
        body: String,
    ) -> Result<Reply, AppError> {
        self.run(id, post(endpoint(provider), headers(provider, key), body))
            .await
    }

    async fn run(
        &self,
        id: String,
        request: impl Future<Output = Result<Reply, AppError>>,
    ) -> Result<Reply, AppError> {
        let (stop, stopped) = oneshot::channel();
        self.running().insert(id.clone(), stop);
        let reply = tokio::select! {
            reply = request => reply,
            _ = stopped => Err(AppError::Cancelled),
        };
        self.running().remove(&id);
        reply
    }

    pub fn cancel(&self, id: &str) {
        self.running().remove(id);
    }
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::Arc;
    use std::thread;

    use tauri::async_runtime::{block_on, spawn};

    use super::*;

    /// Answers one local request with `reply` and returns what the client sent.
    fn serve(reply: Vec<u8>) -> (String, thread::JoinHandle<String>) {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/", server.local_addr().unwrap());
        let request = thread::spawn(move || {
            let (mut stream, _) = server.accept().unwrap();
            let mut received = Vec::new();
            let mut chunk = [0; 1024];
            while !received.ends_with(b"{\"question\":1}") {
                let size = stream.read(&mut chunk).unwrap();
                received.extend_from_slice(&chunk[..size]);
            }
            // The client may hang up early on an oversized reply.
            let _ = stream.write_all(&reply);
            String::from_utf8(received).unwrap()
        });
        (url, request)
    }

    fn key() -> ApiKey {
        ApiKey::try_from("example-test-key".to_owned()).unwrap()
    }

    fn ask(url: &str, provider: Provider) -> Result<Reply, AppError> {
        block_on(post(
            url,
            headers(provider, &key()),
            "{\"question\":1}".into(),
        ))
    }

    #[test]
    fn each_provider_gets_its_own_auth_header_and_the_body_as_sent() {
        for (provider, header) in [
            (Provider::OpenAi, "authorization: Bearer example-test-key"),
            (Provider::Anthropic, "x-api-key: example-test-key"),
        ] {
            let (url, request) =
                serve(b"HTTP/1.1 429 Slow\r\ncontent-length: 2\r\n\r\n{}".to_vec());
            let reply = ask(&url, provider).unwrap();
            assert_eq!((reply.status, reply.body.as_str()), (429, "{}"));
            let request = request.join().unwrap();
            assert!(request.contains(header), "{request}");
            assert_eq!(request.matches("example-test-key").count(), 1);
        }
    }

    #[test]
    fn a_redirect_is_reported_instead_of_followed() {
        let (url, request) = serve(
            b"HTTP/1.1 307 Moved\r\nlocation: http://127.0.0.1:9/\r\ncontent-length: 0\r\n\r\n"
                .to_vec(),
        );
        assert_eq!(ask(&url, Provider::OpenAi).unwrap().status, 307);
        request.join().unwrap();
    }

    #[test]
    fn an_endless_reply_is_cut_off() {
        let mut reply = b"HTTP/1.1 200 OK\r\nconnection: close\r\n\r\n".to_vec();
        reply.resize(MAX_REPLY_BYTES + 5000, b'x');
        let (url, request) = serve(reply);
        assert!(matches!(
            ask(&url, Provider::Anthropic),
            Err(AppError::ReplyTooLarge)
        ));
        request.join().unwrap();
    }

    #[test]
    fn cancelling_stops_only_the_named_request() {
        let requests = Arc::new(Requests::default());
        let start = |id: &'static str| {
            let requests = requests.clone();
            spawn(async move {
                requests
                    .run(id.into(), std::future::pending::<Result<Reply, AppError>>())
                    .await
            })
        };
        let first = start("first");
        let _second = start("second");
        while requests.running().len() < 2 {
            thread::yield_now();
        }
        requests.cancel("first");
        requests.cancel("unknown");
        assert!(matches!(block_on(first).unwrap(), Err(AppError::Cancelled)));
        assert!(requests.running().contains_key("second"));
    }

    #[test]
    fn headers_hide_the_key_from_debug_output() {
        for provider in Provider::ALL {
            let printed = format!("{:?}", headers(provider, &key()));
            assert!(!printed.contains("example-test-key"));
        }
    }
}
