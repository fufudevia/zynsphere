use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Serialize, Deserialize)]
pub struct FileEntry {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub extension: String,
    pub is_pdf: bool,
    pub is_image: bool,
}

/// Reveal a file in Windows Explorer
#[tauri::command]
pub async fn reveal_in_explorer(path: String) -> Result<(), String> {
    let path_buf = PathBuf::from(&path);

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg("/select,")
            .arg(&path_buf)
            .spawn()
            .map_err(|e| format!("Cannot open Explorer: {e}"))?;
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("-R")
            .arg(&path_buf)
            .spawn()
            .map_err(|e| format!("Cannot open Finder: {e}"))?;
    }

    Ok(())
}

/// Open a file with its default application
#[tauri::command]
pub async fn open_file(path: String) -> Result<(), String> {
    let path_buf = PathBuf::from(&path);

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &path_buf.to_string_lossy()])
            .spawn()
            .map_err(|e| format!("Cannot open file: {e}"))?;
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&path_buf)
            .spawn()
            .map_err(|e| format!("Cannot open file: {e}"))?;
    }

    Ok(())
}

/// Get info about a file
#[tauri::command]
pub async fn get_file_info(path: String) -> Result<FileEntry, String> {
    let path_buf = PathBuf::from(&path);

    let meta = std::fs::metadata(&path_buf).map_err(|e| format!("Cannot read file: {e}"))?;

    let name = path_buf
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Unknown")
        .to_string();

    let extension = path_buf
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();

    let is_pdf = extension == "pdf";
    let is_image = matches!(
        extension.as_str(),
        "jpg" | "jpeg" | "png" | "bmp" | "tiff" | "tif" | "gif"
    );

    Ok(FileEntry {
        path,
        name,
        size: meta.len(),
        extension,
        is_pdf,
        is_image,
    })
}

/// Read a file and return its content as a base64-encoded string.
/// This bypasses all WebView protocol/CORS issues for preview.
#[tauri::command]
pub async fn read_file_base64(path: String) -> Result<String, String> {
    let bytes = std::fs::read(&path)
        .map_err(|e| format!("Cannot read '{}': {}", path, e))?;
    Ok(STANDARD.encode(&bytes))
}

/// Get temp directory for output files
#[tauri::command]
pub async fn get_temp_dir() -> Result<String, String> {
    let dir = std::env::temp_dir().join("zynsphere");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Cannot create temp dir: {e}"))?;
    Ok(dir.to_string_lossy().to_string())
}

/// Rename a file within its current directory, return the new absolute path
#[tauri::command]
pub async fn rename_file(old_path: String, new_name: String) -> Result<String, String> {
    let old = PathBuf::from(&old_path);
    let parent = old
        .parent()
        .ok_or("Impossible de déterminer le dossier parent")?;
    let new = parent.join(&new_name);

    if new.exists() {
        return Err(format!("Un fichier nommé « {} » existe déjà dans ce dossier", new_name));
    }

    std::fs::rename(&old, &new)
        .map_err(|e| format!("Renommage impossible : {e}"))?;

    Ok(new.to_string_lossy().to_string())
}
