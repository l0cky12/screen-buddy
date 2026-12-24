//! Voice questions. WebView2 has no speech recognition, so the desktop app uses
//! the one built into Windows and returns a single phrase as editable text.

use crate::error::AppError;

#[cfg(windows)]
pub use win32::Dictation;

#[cfg(windows)]
mod win32 {
    use std::sync::{Mutex, MutexGuard};
    use std::time::Duration;

    use windows::core::{Error, HRESULT};
    use windows::Media::SpeechRecognition::{SpeechRecognitionResultStatus, SpeechRecognizer};
    use windows::Win32::Foundation::E_ACCESSDENIED;

    use super::AppError;

    /// "The speech privacy policy was not accepted prior to attempting a speech recognition."
    const PRIVACY_POLICY_DECLINED: HRESULT = HRESULT(0x8004_5509_u32 as i32);

    #[derive(Default)]
    pub struct Dictation(Mutex<Option<SpeechRecognizer>>);

    fn explain(error: Error) -> AppError {
        AppError::Dictation(match error.code() {
            PRIVACY_POLICY_DECLINED => {
                "Turn on online speech recognition in Windows Settings, under Privacy & security, then Speech. You can type instead."
            }
            E_ACCESSDENIED => {
                "Microphone access is blocked. Allow desktop apps to use it in Windows Settings, or type your question."
            }
            _ => "Windows couldn’t start voice input. You can type instead.",
        })
    }

    fn outcome(status: SpeechRecognitionResultStatus, text: String) -> Result<String, AppError> {
        use SpeechRecognitionResultStatus as Status;
        Err(AppError::Dictation(match status {
            Status::Success if !text.trim().is_empty() => return Ok(text),
            Status::UserCanceled => return Ok(String::new()),
            Status::Success | Status::TimeoutExceeded | Status::PauseLimitExceeded => {
                "I didn’t hear anything. Try again or type your question."
            }
            Status::MicrophoneUnavailable => "No microphone is available. You can type instead.",
            Status::NetworkFailure => "Voice input needs a connection. You can type instead.",
            Status::TopicLanguageNotSupported | Status::GrammarLanguageMismatch => {
                "Windows can’t transcribe your display language. You can type instead."
            }
            _ => "Voice input stopped. Try again or type your question.",
        }))
    }

    impl Dictation {
        fn active(&self) -> MutexGuard<'_, Option<SpeechRecognizer>> {
            self.0
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
        }

        /// Listens for one phrase. Blocks until it ends, so call it off the main thread.
        pub fn listen(&self) -> Result<String, AppError> {
            let recognizer = SpeechRecognizer::new().map_err(explain)?;
            self.stop();
            *self.active() = Some(recognizer.clone());
            let heard = Self::transcribe(&recognizer);
            // Leave a recognizer that replaced this one alone.
            self.active().take_if(|current| *current == recognizer);
            let _ = recognizer.Close();
            heard
        }

        fn transcribe(recognizer: &SpeechRecognizer) -> Result<String, AppError> {
            let result = (|| {
                let timeouts = recognizer.Timeouts()?;
                timeouts.SetInitialSilenceTimeout(Duration::from_secs(8).into())?;
                timeouts.SetEndSilenceTimeout(Duration::from_millis(1200).into())?;
                // Without a constraint, Windows compiles its general dictation grammar.
                recognizer.CompileConstraintsAsync()?.join()?;
                let result = recognizer.RecognizeAsync()?.join()?;
                Ok((result.Status()?, result.Text()?.to_string()))
            })()
            .map_err(explain)?;
            outcome(result.0, result.1)
        }

        pub fn stop(&self) {
            if let Some(recognizer) = self.active().take() {
                let _ = recognizer.StopRecognitionAsync();
            }
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn a_blocked_policy_or_microphone_says_which_setting_to_change() {
            let message = |code| explain(Error::from_hresult(code)).to_string();
            assert!(message(PRIVACY_POLICY_DECLINED).contains("online speech recognition"));
            assert!(message(E_ACCESSDENIED).contains("Microphone access"));
        }

        #[test]
        fn silence_is_an_error_but_cancelling_is_not() {
            use SpeechRecognitionResultStatus as Status;
            assert_eq!(
                outcome(Status::Success, "What is this?".into()).unwrap(),
                "What is this?"
            );
            assert_eq!(outcome(Status::UserCanceled, String::new()).unwrap(), "");
            assert!(outcome(Status::Success, "  ".into()).is_err());
            assert!(outcome(Status::TimeoutExceeded, String::new()).is_err());
        }
    }
}

#[cfg(not(windows))]
#[derive(Default)]
pub struct Dictation;

#[cfg(not(windows))]
impl Dictation {
    pub fn listen(&self) -> Result<String, AppError> {
        Err(AppError::Dictation(
            "Voice input is only available on Windows. You can type instead.",
        ))
    }

    pub fn stop(&self) {}
}
