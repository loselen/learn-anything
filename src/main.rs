use std::io::Read;
use std::process;

use chrono::Utc;
use clap::Parser;

use learn_anything::cli::shared::RealPageFetcher;
use learn_anything::cli::{dispatch, Cli, Command, MapCmd};
use learn_anything::paths::{db_path, PathContext};
use learn_anything::store::SqliteStore;

fn main() {
    let cli = Cli::parse();
    let stdin_text = if matches!(
        cli.command,
        Command::Map {
            cmd: MapCmd::Apply { file: None }
        }
    ) {
        let mut buf = String::new();
        if let Err(e) = std::io::stdin().read_to_string(&mut buf) {
            eprintln!("learn: failed to read stdin: {e}");
            process::exit(1);
        }
        Some(buf)
    } else {
        None
    };

    let path = db_path(&PathContext::current());
    let store = match SqliteStore::open(&path) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("learn: {e}");
            process::exit(1);
        }
    };

    match dispatch(
        &store,
        cli.command,
        Utc::now(),
        &RealPageFetcher,
        stdin_text.as_deref(),
    ) {
        Ok(out) => {
            if cli.json {
                println!("{}", serde_json::to_string(&out.json).unwrap());
            } else {
                println!("{}", out.text);
            }
        }
        Err(e) => {
            eprintln!("learn: {e}");
            process::exit(1);
        }
    }
}
