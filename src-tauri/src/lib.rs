mod commands;

use tauri::Manager;
use commands::file::{get_file_info, get_temp_dir, open_file, read_file_base64, rename_file, reveal_in_explorer};
use commands::pdf::{
    add_signature, clear_metadata, compress_image, compress_pdf, delete_pages, edit_metadata,
    extract_pages, get_pdf_info, images_to_pdf, merge_pdfs, merge_pdfs_custom, rotate_pages,
    split_pdf, write_bytes_to_path,
    // New commands — sécurité, annotation, formulaires, comparaison
    unlock_pdf, protect_pdf, add_text_watermark, add_page_numbers, flatten_pdf, repair_pdf,
    pdf_to_text, compare_pdfs, redact_pdf_areas, get_form_fields, fill_form_fields,
    // Conversion de documents (embarquée, zéro dépendance externe)
    office_to_pdf, pdf_to_office_format, html_to_pdf, html_str_to_pdf,
    // Détection de dépendances système
    check_libreoffice,
};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .setup(|app| {
            // Icône de la barre de titre Windows (doit être définie programmatiquement en Tauri v2)
            if let Some(window) = app.get_webview_window("main") {
                if let Some(icon) = app.default_window_icon() {
                    let _ = window.set_icon(icon.clone());
                }
            }

            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // PDF commands
            get_pdf_info,
            merge_pdfs,
            merge_pdfs_custom,
            extract_pages,
            delete_pages,
            rotate_pages,
            compress_pdf,
            compress_image,
            edit_metadata,
            split_pdf,
            images_to_pdf,
            clear_metadata,
            write_bytes_to_path,
            // New PDF commands
            unlock_pdf,
            protect_pdf,
            add_text_watermark,
            add_page_numbers,
            flatten_pdf,
            repair_pdf,
            pdf_to_text,
            compare_pdfs,
            redact_pdf_areas,
            get_form_fields,
            fill_form_fields,
            office_to_pdf,
            pdf_to_office_format,
            html_to_pdf,
            html_str_to_pdf,
            check_libreoffice,
            // File commands
            get_file_info,
            get_temp_dir,
            read_file_base64,
            reveal_in_explorer,
            open_file,
            rename_file,
            add_signature,
        ])
        .run(tauri::generate_context!())
        .expect("error while running ZynSphere");
}
