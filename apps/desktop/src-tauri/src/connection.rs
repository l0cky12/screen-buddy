//! Which provider answers questions. The choice is a small JSON file in the
//! app's config folder; the keys live in [`crate::keys`].

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::error::AppError;
use crate::keys::{self, ApiKey};

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    OpenAi,
    Anthropic,
}

impl Provider {
    pub const ALL: [Self; 2] = [Self::OpenAi, Self::Anthropic];
}

#[derive(Default, Deserialize, Serialize)]
struct Saved {
    #[serde(default)]
    provider: Option<Provider>,
}

fn read(path: &Path) -> Option<Provider> {
    // A missing or damaged file means demo mode, which never sends anything.
    let text = fs::read_to_string(path).ok()?;
    serde_json::from_str::<Saved>(&text).ok()?.provider
}

fn write(path: &Path, provider: Option<Provider>) -> io::Result<()> {
    if let Some(folder) = path.parent() {
        fs::create_dir_all(folder)?;
    }
    // Replace the file in one step so a crash can't leave half of it behind.
    let draft = path.with_extension("json.new");
    fs::write(&draft, serde_json::to_vec(&Saved { provider })?)?;
    fs::rename(draft, path)
}

fn settings_file(app: &AppHandle) -> Result<PathBuf, AppError> {
    Ok(app.path().app_config_dir()?.join("settings.json"))
}

pub fn current(app: &AppHandle) -> Option<Provider> {
    settings_file(app).ok().and_then(|path| read(&path))
}

pub fn saved_keys() -> Vec<Provider> {
    Provider::ALL
        .into_iter()
        .filter(|provider| matches!(keys::read(*provider), Ok(Some(_))))
        .collect()
}

/// Switches provider, storing `api_key` first when the student entered one.
pub fn choose(
    app: &AppHandle,
    provider: Option<Provider>,
    api_key: Option<ApiKey>,
) -> Result<(), AppError> {
    if let Some(provider) = provider {
        match api_key {
            Some(key) => keys::save(provider, &key)?,
            None if keys::read(provider)?.is_none() => return Err(AppError::MissingKey),
            None => {}
        }
    }
    write(&settings_file(app)?, provider)?;
    Ok(())
}

/// Deletes a stored key. Forgetting the active provider's key returns to demo mode.
pub fn forget(app: &AppHandle, provider: Provider) -> Result<(), AppError> {
    keys::forget(provider)?;
    if current(app) == Some(provider) {
        write(&settings_file(app)?, None)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_choice_survives_a_restart_and_damage_falls_back_to_demo() {
        let folder =
            std::env::temp_dir().join(format!("screen-buddy-settings-{}", std::process::id()));
        let path = folder.join("nested").join("settings.json");
        assert_eq!(read(&path), None);
        write(&path, Some(Provider::Anthropic)).unwrap();
        assert_eq!(read(&path), Some(Provider::Anthropic));
        write(&path, None).unwrap();
        assert_eq!(read(&path), None);
        fs::write(&path, "{\"provider\":\"someone-else\"}").unwrap();
        assert_eq!(read(&path), None);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn providers_use_the_names_the_frontend_sends() {
        let names = serde_json::to_value(Provider::ALL).unwrap();
        assert_eq!(names, serde_json::json!(["openai", "anthropic"]));
    }
}
