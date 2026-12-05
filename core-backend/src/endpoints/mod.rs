pub mod streamers;



#[cfg(test)]
mod tests {
    use crate::ApiDoc;
    use utoipa::OpenApi;

    /// Manually run with: `cargo test generate_openapi_docs -- --ignored`
    #[test]
    #[ignore = "manual: writes docs/openapi.json and docs/openapi.md"]
    fn generate_openapi_docs() {
        let manifest_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let json_path = manifest_dir.join("docs/openapi.json");
        let md_path = manifest_dir.join("docs/openapi.md");
        let script_path = manifest_dir.join("scripts/openapi_to_md/main.py");

        let json = ApiDoc::openapi()
            .to_pretty_json()
            .expect("failed to serialize OpenAPI spec");

        std::fs::write(&json_path, json).expect("failed to write openapi.json");
        println!("OpenAPI spec written to {}", json_path.display());

        let output = std::process::Command::new("python3")
            .arg(&script_path)
            .arg(&json_path)
            .arg("-o")
            .arg(&md_path)
            .output()
            .expect("failed to execute scripts/openapi_to_md/main.py with python3");

        if !output.status.success() {
            let stdout = String::from_utf8_lossy(&output.stdout);
            let stderr = String::from_utf8_lossy(&output.stderr);
            panic!(
                "openapi_to_md.py failed with exit code {:?}:\nSTDOUT:\n{}\nSTDERR:\n{}",
                output.status.code(),
                stdout,
                stderr
            );
        }

        if !output.stderr.is_empty() {
            eprintln!("{}", String::from_utf8_lossy(&output.stderr));
        }

        println!("OpenAPI markdown written to {}", md_path.display());
    }


    /// Verifies that `docs/openapi.json` and `docs/openapi.md` match the REST API documentation (`ApiDoc`).
    /// Runs in CI pipelines to ensure documentation is kept up-to-date.
    #[test]
    fn test_openapi_docs_match_api() {
        let manifest_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let json_path = manifest_dir.join("docs/openapi.json");
        let md_path = manifest_dir.join("docs/openapi.md");
        let script_path = manifest_dir.join("scripts/openapi_to_md/main.py");

        // 1. Verify docs/openapi.json matches ApiDoc::openapi()
        let on_disk_json = std::fs::read_to_string(&json_path).unwrap_or_else(|e| {
            panic!(
                "failed to read {} ({}). Run `cargo test generate_openapi_docs -- --ignored` to generate it.",
                json_path.display(),
                e
            )
        });

        let expected_json = ApiDoc::openapi()
            .to_pretty_json()
            .expect("failed to serialize OpenAPI spec");

        assert_eq!(
            on_disk_json.replace("\r\n", "\n").trim(),
            expected_json.replace("\r\n", "\n").trim(),
            "docs/openapi.json is out of date with the OpenAPI documentation offered by the REST API (ApiDoc). \
             Run `cargo test generate_openapi_docs -- --ignored` to update it."
        );

        // 2. Verify docs/openapi.md matches rendered markdown from openapi_to_md.py
        let on_disk_md = std::fs::read_to_string(&md_path).unwrap_or_else(|e| {
            panic!(
                "failed to read {} ({}). Run `cargo test generate_openapi_docs -- --ignored` to generate it.",
                md_path.display(),
                e
            )
        });

        let output = std::process::Command::new("python3")
            .arg(&script_path)
            .arg(&json_path)
            .output()
            .expect("failed to execute scripts/openapi_to_md/main.py with python3");

        assert!(
            output.status.success(),
            "scripts/openapi_to_md/main.py failed with status {:?}:\nSTDOUT:\n{}\nSTDERR:\n{}",
            output.status.code(),
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );

        let generated_md = String::from_utf8(output.stdout)
            .expect("openapi_to_md.py output was not valid UTF-8");

        assert_eq!(
            on_disk_md.replace("\r\n", "\n").trim(),
            generated_md.replace("\r\n", "\n").trim(),
            "docs/openapi.md is out of date with the rendered OpenAPI documentation. \
             Run `cargo test generate_openapi_docs -- --ignored` to update it."
        );
    }
}
