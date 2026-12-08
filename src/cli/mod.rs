//! CLI parser (`clap`), dispatch, and execution seam.

pub mod commands;
pub mod output;
pub mod shared;

use chrono::{DateTime, Utc};
use clap::{Args, Parser, Subcommand};

use crate::store::SqliteStore;

use commands::{goal, graph, learn, map_apply, status, topic, transfer};
use output::{CliError, Output};
use shared::PageFetcher;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Parser)]
#[command(
    name = "learn",
    version = VERSION,
    disable_version_flag = true,
    about = "the learner map behind the learn-anything skills"
)]
pub struct Cli {
    /// JSON output
    #[arg(long, global = true)]
    pub json: bool,

    /// Show version
    #[arg(short = 'v', short_alias = 'V', long = "version", action = clap::ArgAction::Version)]
    pub version: Option<bool>,

    #[command(subcommand)]
    pub command: Command,
}

#[derive(Debug, Subcommand)]
pub enum Command {
    /// Session-start summary
    Status,
    /// Manage learning goals
    Goal {
        #[command(subcommand)]
        cmd: GoalCmd,
    },
    /// Manage topics
    Topic {
        #[command(subcommand)]
        cmd: TopicCmd,
    },
    /// Manage prerequisite edges
    Edge {
        #[command(subcommand)]
        cmd: EdgeCmd,
    },
    /// Manage sources
    Source {
        #[command(subcommand)]
        cmd: SourceCmd,
    },
    /// Record learner evidence
    Evidence {
        #[command(subcommand)]
        cmd: EvidenceCmd,
    },
    /// Next step for a goal
    Next { goal_id: String },
    /// List due reviews
    Due {
        #[arg(long)]
        goal: Option<String>,
    },
    /// Show or save goal roadmap
    Roadmap {
        goal_id: String,
        #[arg(long)]
        save: bool,
        #[arg(long)]
        reason: Option<String>,
    },
    /// Manage learner profile
    Profile {
        #[command(subcommand)]
        cmd: ProfileCmd,
    },
    /// Export database to JSON
    Export {
        #[arg(long)]
        out: Option<String>,
    },
    /// Import JSON export into an empty database
    Import { file: String },
    /// Wipe all learner data (requires --confirm)
    Reset {
        #[arg(long)]
        confirm: bool,
    },
    /// Batch map operations
    Map {
        #[command(subcommand)]
        cmd: MapCmd,
    },
}

#[derive(Debug, Subcommand)]
pub enum GoalCmd {
    Add {
        #[arg(long)]
        target: String,
        #[arg(long)]
        text: String,
        #[arg(long)]
        why: String,
        #[arg(long)]
        depth: String,
    },
    List,
    Show { goal_id: String },
    Delete { goal_id: String },
}

#[derive(Debug, Subcommand)]
pub enum TopicCmd {
    Add {
        #[arg(long)]
        title: String,
        #[arg(long = "can-do")]
        can_do: String,
        #[arg(long)]
        subject: String,
        #[arg(long)]
        stage: Vec<String>,
    },
    Find {
        #[arg(required = true)]
        text: Vec<String>,
    },
    Show { topic_id: String },
    Split {
        topic_id: String,
        #[arg(long)]
        stage: usize,
        #[arg(long)]
        title: String,
        #[arg(long = "can-do")]
        can_do: String,
        #[arg(long = "stage-text")]
        stage_text: Vec<String>,
    },
    Merge { keep_id: String, drop_id: String },
}

#[derive(Debug, Subcommand)]
pub enum EdgeCmd {
    Add(EdgeAddArgs),
    Remove { topic_id: String, prereq_id: String },
}

#[derive(Debug, Args)]
pub struct EdgeAddArgs {
    pub topic_id: String,
    pub prereq_id: String,
    #[arg(long)]
    pub source: Option<String>,
    #[arg(long)]
    pub locator: Option<String>,
    #[arg(long)]
    pub quote: Option<String>,
    #[arg(long)]
    pub encompass: Option<String>,
}

#[derive(Debug, Subcommand)]
pub enum SourceCmd {
    Add(SourceAddArgs),
    Read {
        source: String,
        #[arg(long)]
        save: bool,
    },
    Link {
        topic_id: String,
        source_id: String,
        #[arg(long)]
        role: String,
        #[arg(long)]
        locator: Option<String>,
    },
}

#[derive(Debug, Args)]
pub struct SourceAddArgs {
    #[arg(long)]
    pub title: String,
    #[arg(long)]
    pub url: String,
    #[arg(long)]
    pub tier: String,
    #[arg(long)]
    pub outline: String,
    #[arg(long)]
    pub authors: Option<String>,
    #[arg(long)]
    pub publisher: Option<String>,
    #[arg(long)]
    pub license: Option<String>,
    #[arg(long = "archive-url")]
    pub archive_url: Option<String>,
    #[arg(long)]
    pub locator: Option<String>,
}

#[derive(Debug, Subcommand)]
pub enum EvidenceCmd {
    Add {
        topic_id: String,
        #[arg(long)]
        score: String,
        #[arg(long)]
        kind: String,
        #[arg(long)]
        source: String,
        #[arg(long, default_value_t = 0)]
        hints: usize,
        #[arg(long, default_value = "")]
        note: String,
        #[arg(long)]
        goal: Option<String>,
    },
}

#[derive(Debug, Subcommand)]
pub enum ProfileCmd {
    Set {
        #[arg(long)]
        language: Option<String>,
    },
    Show,
}

#[derive(Debug, Subcommand)]
pub enum MapCmd {
    Apply {
        #[arg(long)]
        file: Option<String>,
    },
}

pub struct Execution {
    pub output: Output,
    pub json: bool,
}

/// Parses `argv` (including program name at index 0) and runs the command against `store`.
pub fn execute(
    store: &SqliteStore,
    argv: &[&str],
    now: DateTime<Utc>,
    fetcher: &dyn PageFetcher,
    stdin_text: Option<&str>,
) -> Result<Execution, CliError> {
    let cli = Cli::try_parse_from(argv).map_err(|e| CliError::new(e.to_string()))?;
    let json = cli.json;
    let output = dispatch(store, cli.command, now, fetcher, stdin_text)?;
    Ok(Execution { output, json })
}

pub fn dispatch(
    store: &SqliteStore,
    command: Command,
    now: DateTime<Utc>,
    fetcher: &dyn PageFetcher,
    stdin_text: Option<&str>,
) -> Result<Output, CliError> {
    match command {
        Command::Status => status::status(store, now),
        Command::Goal { cmd } => match cmd {
            GoalCmd::Add {
                target,
                text,
                why,
                depth,
            } => {
                let d = goal::parse_depth(&depth)?;
                goal::goal_add(store, &target, &text, &why, d, now)
            }
            GoalCmd::List => goal::goal_list(store, now),
            GoalCmd::Show { goal_id } => goal::goal_show(store, &goal_id, now),
            GoalCmd::Delete { goal_id } => goal::goal_delete(store, &goal_id),
        },
        Command::Topic { cmd } => match cmd {
            TopicCmd::Add {
                title,
                can_do,
                subject,
                stage,
            } => topic::topic_add(store, title, can_do, subject, stage, now),
            TopicCmd::Find { text } => topic::topic_find(store, &text.join(" ")),
            TopicCmd::Show { topic_id } => topic::topic_show(store, &topic_id, now),
            TopicCmd::Split {
                topic_id,
                stage,
                title,
                can_do,
                stage_text,
            } => topic::topic_split(store, &topic_id, stage, title, can_do, stage_text, now),
            TopicCmd::Merge { keep_id, drop_id } => topic::topic_merge(store, &keep_id, &drop_id),
        },
        Command::Edge { cmd } => match cmd {
            EdgeCmd::Add(a) => graph::edge_add(
                store,
                &a.topic_id,
                &a.prereq_id,
                a.source,
                a.locator,
                a.quote,
                a.encompass,
            ),
            EdgeCmd::Remove {
                topic_id,
                prereq_id,
            } => graph::edge_remove(store, &topic_id, &prereq_id),
        },
        Command::Source { cmd } => match cmd {
            SourceCmd::Add(a) => {
                let tier = graph::parse_tier(&a.tier)?;
                graph::source_add(
                    store,
                    fetcher,
                    a.title,
                    a.url,
                    tier,
                    a.outline,
                    a.authors,
                    a.publisher,
                    a.license,
                    a.archive_url,
                    a.locator,
                    now,
                )
            }
            SourceCmd::Read { source, save } => {
                graph::source_read(store, fetcher, &source, save, now)
            }
            SourceCmd::Link {
                topic_id,
                source_id,
                role,
                locator,
            } => {
                let r = graph::parse_role(&role)?;
                graph::source_link(store, &topic_id, &source_id, r, locator)
            }
        },
        Command::Evidence { cmd } => match cmd {
            EvidenceCmd::Add {
                topic_id,
                score,
                kind,
                source,
                hints,
                note,
                goal,
            } => {
                let sc = learn::parse_score(&score)?;
                let kd = learn::parse_kind(&kind)?;
                let src = learn::parse_direct_source(&source)?;
                learn::evidence_add(store, &topic_id, sc, kd, src, hints, note, goal, now)
            }
        },
        Command::Next { goal_id } => learn::next_cmd(store, &goal_id, now),
        Command::Due { goal } => learn::due_cmd(store, goal, now),
        Command::Roadmap {
            goal_id,
            save,
            reason,
        } => learn::roadmap_cmd(store, &goal_id, save, reason, now),
        Command::Profile { cmd } => match cmd {
            ProfileCmd::Set { language } => transfer::profile_set(store, language),
            ProfileCmd::Show => transfer::profile_show(store),
        },
        Command::Export { out } => transfer::export_cmd(store, out),
        Command::Import { file } => transfer::import_cmd(store, &file),
        Command::Reset { confirm } => transfer::reset_cmd(store, confirm),
        Command::Map { cmd } => match cmd {
            MapCmd::Apply { file } => map_apply::map_apply(
                store,
                fetcher,
                file,
                stdin_text,
                now,
            ),
        },
    }
}
