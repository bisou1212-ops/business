#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod files;
mod fonts;
mod office;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            files::startup_files,
            files::read_file,
            files::save_file,
            files::path_exists,
            fonts::find_font,
            office::office_to_pdf
        ])
        .run(tauri::generate_context!())
        .expect("failed to start PDF Studio");
}
