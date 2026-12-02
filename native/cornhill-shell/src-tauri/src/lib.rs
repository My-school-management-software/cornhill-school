#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Retain Phase B's capability-free shell. A validation build is separate
    // and permits navigation only inside its explicitly generated test origin.
    #[cfg(not(feature = "phase-ab-validation"))]
    let builder = tauri::Builder::default();

    #[cfg(feature = "phase-ab-validation")]
    let builder = tauri::Builder::default().setup(|app| {
        use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
        let config = app.config();
        if config.identifier != "ug.co.cornhill.school.validation" ||
            !config.app.security.capabilities.is_empty() ||
            config.app.windows.len() != 1 || config.app.windows[0].create {
            return Err("The isolated CORNHILL validation configuration is required.".into());
        }
        let window = &config.app.windows[0];
        let WebviewUrl::External(target) = &window.url else {
            return Err("The isolated CORNHILL HTTPS authority is missing.".into());
        };
        let host = target.host_str().unwrap_or("");
        let allowed_host = host.starts_with("chs-validation.") ||
            host == "chs-authority.info-cornhillnurandprisch2026.workers.dev";
        if target.scheme() != "https" || !allowed_host ||
            !target.username().is_empty() || target.password().is_some() ||
            target.port().is_some() || target.path() != "/app" ||
            target.query().is_some() || target.fragment().is_some() {
            return Err("The isolated CORNHILL HTTPS authority is invalid.".into());
        }
        let origin = target.origin();
        WebviewWindowBuilder::from_config(app, window)?
            .on_navigation(move |url| url.origin() == origin)
            .build()?;
        Ok(())
    });

    builder.run(tauri::generate_context!())
        .expect("failed to run CORNHILL native application");
}
