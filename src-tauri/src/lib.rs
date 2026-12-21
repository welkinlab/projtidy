mod ai_analyzer;
mod commands;
mod executor;
mod git_inspector;
mod ide_links;
mod models;
mod scanner;
mod store;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            commands::get_config,
            commands::save_config,
            commands::set_api_key,
            commands::clear_api_key,
            commands::scan_projects,
            commands::get_inventory,
            commands::list_ollama_models,
            commands::test_ai_connection,
            commands::set_project_category,
            commands::update_project_meta,
            commands::batch_update_project_meta,
            commands::get_project_readme,
            commands::analyze_project,
            commands::analyze_projects,
            commands::export_ai_briefs,
            commands::import_ai_results,
            commands::preview_actions,
            commands::execute_actions,
            commands::get_action_logs,
            commands::undo_move,
            commands::export_index_md,
            commands::detect_git_owners,
            commands::verify_github_forks,
            commands::detect_ides,
            commands::reveal_in_finder,
            commands::open_in_terminal,
            commands::open_in_ide,
            commands::open_privacy_settings
        ])
        .run(tauri::generate_context!())
        .expect("ProjTidy 启动失败");
}

#[cfg(test)]
mod tests;
