//! Provider keys. On Windows they live in Credential Manager, encrypted for the
//! signed-in user. The webviews can save or forget a key but never read one back.

use std::fmt;

use serde::Deserialize;

use crate::connection::Provider;
use crate::error::AppError;

/// A provider key. It has no `Display` and a redacted `Debug`, so it can't end
/// up in a log line by accident.
#[derive(Clone, Deserialize, PartialEq)]
#[serde(try_from = "String")]
pub struct ApiKey(String);

impl ApiKey {
    pub fn reveal(&self) -> &str {
        &self.0
    }
}

impl TryFrom<String> for ApiKey {
    type Error = &'static str;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        let printable = value.bytes().all(|byte| byte.is_ascii_graphic());
        if printable && (8..=512).contains(&value.len()) {
            Ok(Self(value))
        } else {
            Err("Check your API key for missing characters or spaces.")
        }
    }
}

impl fmt::Debug for ApiKey {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("ApiKey(redacted)")
    }
}

/// The name shown in Credential Manager. The uninstaller removes these entries,
/// so keep `installer/hooks.nsh` in step.
fn entry(provider: Provider) -> &'static str {
    match provider {
        Provider::OpenAi => "Screen Buddy/openai",
        Provider::Anthropic => "Screen Buddy/anthropic",
    }
}

pub fn save(provider: Provider, key: &ApiKey) -> Result<(), AppError> {
    store::write(entry(provider), key.reveal())
}

pub fn read(provider: Provider) -> Result<Option<ApiKey>, AppError> {
    // An entry edited by hand into something unusable counts as no key.
    Ok(store::read(entry(provider))?.and_then(|value| ApiKey::try_from(value).ok()))
}

pub fn forget(provider: Provider) -> Result<(), AppError> {
    store::delete(entry(provider))
}

pub use store::PERSISTENT;

#[cfg(windows)]
mod store {
    use windows::core::{Error, HRESULT, HSTRING, PWSTR};
    use windows::Win32::Foundation::ERROR_NOT_FOUND;
    use windows::Win32::Security::Credentials::{
        CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE,
        CRED_TYPE_GENERIC,
    };

    use crate::error::AppError;

    pub const PERSISTENT: bool = true;

    fn failure(error: Error) -> AppError {
        AppError::KeyStore(error.message())
    }

    fn is_missing(error: &Error) -> bool {
        error.code() == HRESULT::from_win32(ERROR_NOT_FOUND.0)
    }

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain([0]).collect()
    }

    pub fn write(entry: &str, secret: &str) -> Result<(), AppError> {
        let mut target = wide(entry);
        let mut user = wide("Screen Buddy");
        let mut blob = secret.as_bytes().to_vec();
        let credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: PWSTR(target.as_mut_ptr()),
            UserName: PWSTR(user.as_mut_ptr()),
            CredentialBlobSize: blob.len() as u32,
            CredentialBlob: blob.as_mut_ptr(),
            // Stay on this PC instead of following a roaming profile.
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        // SAFETY: every pointer refers to a live, NUL-terminated or sized buffer above.
        unsafe { CredWriteW(&credential, 0) }.map_err(failure)
    }

    pub fn read(entry: &str) -> Result<Option<String>, AppError> {
        let mut credential = std::ptr::null_mut::<CREDENTIALW>();
        // SAFETY: Windows allocates the credential and `CredFree` releases it once.
        unsafe {
            match CredReadW(
                &HSTRING::from(entry),
                CRED_TYPE_GENERIC,
                None,
                &mut credential,
            ) {
                Ok(()) => {}
                Err(error) if is_missing(&error) => return Ok(None),
                Err(error) => return Err(failure(error)),
            }
            let CREDENTIALW {
                CredentialBlob: blob,
                CredentialBlobSize: size,
                ..
            } = *credential;
            let secret = if blob.is_null() {
                Vec::new()
            } else {
                std::slice::from_raw_parts(blob, size as usize).to_vec()
            };
            CredFree(credential.cast());
            Ok(String::from_utf8(secret).ok())
        }
    }

    pub fn delete(entry: &str) -> Result<(), AppError> {
        // SAFETY: the name is a NUL-terminated string that outlives the call.
        match unsafe { CredDeleteW(&HSTRING::from(entry), CRED_TYPE_GENERIC, None) } {
            Err(error) if !is_missing(&error) => Err(failure(error)),
            _ => Ok(()),
        }
    }
}

/// Linux and macOS are development targets: keep keys in memory until the app quits.
#[cfg(not(windows))]
mod store {
    use std::collections::HashMap;
    use std::sync::{LazyLock, Mutex, MutexGuard};

    use crate::error::AppError;

    pub const PERSISTENT: bool = false;

    static KEYS: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(Mutex::default);

    fn keys() -> MutexGuard<'static, HashMap<String, String>> {
        KEYS.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn write(entry: &str, secret: &str) -> Result<(), AppError> {
        keys().insert(entry.to_owned(), secret.to_owned());
        Ok(())
    }

    pub fn read(entry: &str) -> Result<Option<String>, AppError> {
        Ok(keys().get(entry).cloned())
    }

    pub fn delete(entry: &str) -> Result<(), AppError> {
        keys().remove(entry);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_stored_key_can_be_read_replaced_and_deleted() {
        // On Windows this uses the real Credential Manager under a name of its own.
        let entry = format!("Screen Buddy/test-{}", std::process::id());
        assert_eq!(store::read(&entry).unwrap(), None);
        store::write(&entry, "first-example-key").unwrap();
        store::write(&entry, "second-example-key").unwrap();
        assert_eq!(
            store::read(&entry).unwrap().as_deref(),
            Some("second-example-key")
        );
        store::delete(&entry).unwrap();
        assert_eq!(store::read(&entry).unwrap(), None);
        store::delete(&entry).unwrap();
    }

    #[test]
    fn rejects_keys_that_would_break_a_header() {
        for bad in [
            "short",
            "has a space in it",
            "line\nbreak-key",
            "kéy-kéy-kéy",
        ] {
            assert!(ApiKey::try_from(bad.to_owned()).is_err());
        }
        assert!(ApiKey::try_from("x".repeat(513)).is_err());
        assert!(ApiKey::try_from("x".repeat(512)).is_ok());
    }

    #[test]
    fn debug_output_hides_the_key() {
        let key = ApiKey::try_from("example-secret-key".to_owned()).unwrap();
        assert_eq!(format!("{key:?}"), "ApiKey(redacted)");
    }
}
