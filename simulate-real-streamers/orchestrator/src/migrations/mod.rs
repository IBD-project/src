//! Database migrations, applied by the orchestrator at startup.
//!
//! Idempotency: `Migrator::up` records applied migrations in the `seaql_migrations` table and skips
//! them on later runs; each migration's SQL is also written with `IF NOT EXISTS` so it is safe even
//! if the object already exists without a matching `seaql_migrations` row.

use sea_orm_migration::prelude::*;

mod m001_create_audio_configs;

pub struct Migrator;

#[async_trait::async_trait]
impl MigratorTrait for Migrator {
    fn migrations() -> Vec<Box<dyn MigrationTrait>> {
        vec![Box::new(m001_create_audio_configs::Migration)]
    }
}
