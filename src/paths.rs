//! Where the learner's database lives.

use std::collections::HashMap;
use std::path::PathBuf;

pub struct PathContext {
    pub env: HashMap<String, String>,
    pub platform: &'static str,
    pub home: PathBuf,
}

impl PathContext {
    pub fn current() -> Self {
        let env = std::env::vars().collect();
        let platform = if cfg!(target_os = "windows") {
            "win32"
        } else if cfg!(target_os = "macos") {
            "macos"
        } else {
            "linux"
        };
        let home = std::env::var_os("HOME")
            .or_else(|| std::env::var_os("USERPROFILE"))
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("."));
        Self {
            env,
            platform,
            home,
        }
    }
}

fn non_empty(env: &HashMap<String, String>, key: &str) -> Option<PathBuf> {
    env.get(key)
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
}

/// `LEARN_HOME` if set, else the platform's per-user data directory plus `learn`.
pub fn data_dir(ctx: &PathContext) -> PathBuf {
    if let Some(dir) = non_empty(&ctx.env, "LEARN_HOME") {
        return dir;
    }
    match ctx.platform {
        "win32" => non_empty(&ctx.env, "APPDATA")
            .unwrap_or_else(|| ctx.home.join("AppData").join("Roaming"))
            .join("learn"),
        "macos" => ctx
            .home
            .join("Library")
            .join("Application Support")
            .join("learn"),
        _ => non_empty(&ctx.env, "XDG_DATA_HOME")
            .unwrap_or_else(|| ctx.home.join(".local").join("share"))
            .join("learn"),
    }
}

pub fn db_path(ctx: &PathContext) -> PathBuf {
    data_dir(ctx).join("learn.db")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_learn_home_and_platform_defaults() {
        let mut env = HashMap::new();
        env.insert("LEARN_HOME".into(), "/tmp/custom-learn".into());
        let ctx = PathContext {
            env,
            platform: "linux",
            home: PathBuf::from("/home/u"),
        };
        assert_eq!(db_path(&ctx), PathBuf::from("/tmp/custom-learn/learn.db"));

        let linux_ctx = PathContext {
            env: HashMap::new(),
            platform: "linux",
            home: PathBuf::from("/home/u"),
        };
        assert_eq!(
            data_dir(&linux_ctx),
            PathBuf::from("/home/u/.local/share/learn")
        );

        let mac_ctx = PathContext {
            env: HashMap::new(),
            platform: "macos",
            home: PathBuf::from("/Users/u"),
        };
        assert_eq!(
            data_dir(&mac_ctx),
            PathBuf::from("/Users/u/Library/Application Support/learn")
        );
    }
}
