use image::{DynamicImage, ImageFormat, ImageEncoder};
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::{PngEncoder, CompressionType, FilterType};
use lopdf::{Dictionary, Document, EncryptionVersion, Object, ObjectId, Permissions, Stream};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use tauri::ipc::Channel;

// ─── Types ────────────────────────────────────────────────────────────────────

#[derive(Debug, Serialize, Clone)]
pub struct MergeProgressEvent {
    pub current: usize,
    pub total: usize,
    pub label: String,
}

/// One input entry for merge_pdfs_custom
#[derive(Debug, Serialize, Deserialize)]
pub struct MergeInputItem {
    pub path: String,
    /// Specific 1-indexed pages to include. None / empty = all pages.
    pub pages: Option<Vec<u32>>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PdfInfo {
    pub path: String,
    pub page_count: u32,
    pub file_size: u64,
    pub title: Option<String>,
    pub author: Option<String>,
    pub subject: Option<String>,
    pub creator: Option<String>,
    pub producer: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct MergeResult {
    pub output_path: String,
    pub page_count: u32,
    pub file_size: u64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct SplitResult {
    pub output_files: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct CompressResult {
    pub output_path: String,
    pub original_size: u64,
    pub compressed_size: u64,
    pub ratio: f64,
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

fn file_size(path: &Path) -> u64 {
    std::fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

fn get_info_string(doc: &Document, key: &[u8]) -> Option<String> {
    doc.trailer
        .get(b"Info")
        .ok()
        .and_then(|o| o.as_reference().ok())
        .and_then(|id| doc.get_object(id).ok())
        .and_then(|o| if let Object::Dictionary(d) = o { Some(d) } else { None })
        .and_then(|d| d.get(key).ok())
        .and_then(|o| match o {
            Object::String(bytes, _) => String::from_utf8_lossy(bytes).into_owned().into(),
            _ => None,
        })
        .filter(|s: &String| !s.is_empty())
}

fn string_obj(s: &str) -> Object {
    Object::String(s.as_bytes().to_vec(), lopdf::StringFormat::Literal)
}

// ─── Commands ─────────────────────────────────────────────────────────────────

#[tauri::command]
pub async fn get_pdf_info(path: String) -> Result<PdfInfo, String> {
    let path_buf = PathBuf::from(&path);
    let size = file_size(&path_buf);
    let doc = Document::load(&path_buf).map_err(|e| format!("Cannot open PDF: {e}"))?;
    let page_count = doc.get_pages().len() as u32;

    Ok(PdfInfo {
        path,
        page_count,
        file_size: size,
        title: get_info_string(&doc, b"Title"),
        author: get_info_string(&doc, b"Author"),
        subject: get_info_string(&doc, b"Subject"),
        creator: get_info_string(&doc, b"Creator"),
        producer: get_info_string(&doc, b"Producer"),
    })
}

/// Merge multiple PDF/image files into one PDF
#[tauri::command]
pub async fn merge_pdfs(
    input_paths: Vec<String>,
    output_path: String,
) -> Result<MergeResult, String> {
    if input_paths.is_empty() {
        return Err("No input files".to_string());
    }

    // Collect all page byte blobs, then assemble
    let mut all_page_bytes: Vec<Vec<u8>> = Vec::new();

    for path_str in &input_paths {
        let path = PathBuf::from(path_str);
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();

        if ext == "pdf" {
            let doc = Document::load(&path)
                .map_err(|e| format!("Cannot open {}: {e}", path.display()))?;
            let pages = doc.get_pages();
            let total = pages.len() as u32;
            for p in 1..=total {
                let page_bytes = extract_single_page_bytes(&doc, p)
                    .map_err(|e| format!("Page {p} of {}: {e}", path.display()))?;
                all_page_bytes.push(page_bytes);
            }
        } else if matches!(ext.as_str(), "jpg" | "jpeg" | "png" | "bmp" | "tiff" | "tif" | "gif") {
            let bytes = image_to_single_page_bytes(&path)
                .map_err(|e| format!("Image {}: {e}", path.display()))?;
            all_page_bytes.push(bytes);
        }
    }

    if all_page_bytes.is_empty() {
        return Err("No valid pages extracted".to_string());
    }

    let mut merged_doc = assemble_pages_from_bytes(all_page_bytes)?;
    let page_count = merged_doc.get_pages().len() as u32;
    let out = PathBuf::from(&output_path);
    merged_doc.save(&out).map_err(|e| format!("Save failed: {e}"))?;

    Ok(MergeResult {
        output_path,
        page_count,
        file_size: file_size(&out),
    })
}

/// Advanced merge: choose specific pages from each input file (with progress events)
#[tauri::command]
pub async fn merge_pdfs_custom(
    inputs: Vec<MergeInputItem>,
    output_path: String,
    on_progress: Channel<MergeProgressEvent>,
) -> Result<MergeResult, String> {
    if inputs.is_empty() {
        return Err("Aucun fichier sélectionné".to_string());
    }

    let total = inputs.len();
    let mut all_page_bytes: Vec<Vec<u8>> = Vec::new();

    for (idx, item) in inputs.iter().enumerate() {
        let path = PathBuf::from(&item.path);
        let label = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("?")
            .to_string();

        let _ = on_progress.send(MergeProgressEvent {
            current: idx + 1,
            total,
            label,
        });

        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();

        if ext == "pdf" {
            let doc = Document::load(&path)
                .map_err(|e| format!("Impossible d'ouvrir {} : {e}", path.display()))?;
            let pdf_total = doc.get_pages().len() as u32;

            let pages_to_use: Vec<u32> = match &item.pages {
                None => (1..=pdf_total).collect(),
                Some(p) if p.is_empty() => (1..=pdf_total).collect(),
                Some(p) => {
                    for &n in p {
                        if n == 0 || n > pdf_total {
                            return Err(format!(
                                "Page {} hors limites (1–{}) pour {}",
                                n,
                                pdf_total,
                                path.file_name().unwrap_or_default().to_string_lossy()
                            ));
                        }
                    }
                    p.clone()
                }
            };

            for p in pages_to_use {
                let bytes = extract_single_page_bytes(&doc, p)
                    .map_err(|e| format!("Page {} de {} : {e}", p, path.display()))?;
                all_page_bytes.push(bytes);
            }
        } else if matches!(ext.as_str(), "jpg" | "jpeg" | "png" | "bmp" | "tiff" | "tif" | "gif")
        {
            let bytes = image_to_single_page_bytes(&path)
                .map_err(|e| format!("Image {} : {e}", path.display()))?;
            all_page_bytes.push(bytes);
        }
    }

    if all_page_bytes.is_empty() {
        return Err("Aucune page valide à fusionner".to_string());
    }

    let mut merged_doc = assemble_pages_from_bytes(all_page_bytes)?;
    let page_count = merged_doc.get_pages().len() as u32;
    let out = PathBuf::from(&output_path);
    merged_doc
        .save(&out)
        .map_err(|e| format!("Sauvegarde échouée : {e}"))?;

    Ok(MergeResult {
        output_path,
        page_count,
        file_size: file_size(&out),
    })
}

/// Extract specific pages (1-indexed) from a PDF into a new PDF
#[tauri::command]
pub async fn extract_pages(
    input_path: String,
    page_numbers: Vec<u32>,
    output_path: String,
) -> Result<MergeResult, String> {
    let path = PathBuf::from(&input_path);
    let doc = Document::load(&path).map_err(|e| format!("Cannot open PDF: {e}"))?;
    let total = doc.get_pages().len() as u32;

    for &p in &page_numbers {
        if p == 0 || p > total {
            return Err(format!("Page {p} out of range (1–{total})"));
        }
    }

    let mut pages_bytes: Vec<Vec<u8>> = Vec::new();
    for &p in &page_numbers {
        let bytes = extract_single_page_bytes(&doc, p)
            .map_err(|e| format!("Page {p}: {e}"))?;
        pages_bytes.push(bytes);
    }

    let mut new_doc = assemble_pages_from_bytes(pages_bytes)?;
    let page_count = new_doc.get_pages().len() as u32;
    let out = PathBuf::from(&output_path);
    new_doc.save(&out).map_err(|e| format!("Save failed: {e}"))?;

    Ok(MergeResult {
        output_path,
        page_count,
        file_size: file_size(&out),
    })
}

/// Delete pages from a PDF
#[tauri::command]
pub async fn delete_pages(
    input_path: String,
    page_numbers: Vec<u32>,
    output_path: String,
) -> Result<MergeResult, String> {
    let path = PathBuf::from(&input_path);
    let doc = Document::load(&path).map_err(|e| format!("Cannot open PDF: {e}"))?;
    let total = doc.get_pages().len() as u32;
    let keep: Vec<u32> = (1..=total).filter(|p| !page_numbers.contains(p)).collect();

    if keep.is_empty() {
        return Err("Cannot delete all pages".to_string());
    }

    let mut pages_bytes: Vec<Vec<u8>> = Vec::new();
    for &p in &keep {
        let bytes = extract_single_page_bytes(&doc, p)
            .map_err(|e| format!("Page {p}: {e}"))?;
        pages_bytes.push(bytes);
    }

    let mut new_doc = assemble_pages_from_bytes(pages_bytes)?;
    let page_count = new_doc.get_pages().len() as u32;
    let out = PathBuf::from(&output_path);
    new_doc.save(&out).map_err(|e| format!("Save failed: {e}"))?;

    Ok(MergeResult {
        output_path,
        page_count,
        file_size: file_size(&out),
    })
}

/// Rotate pages in a PDF
#[tauri::command]
pub async fn rotate_pages(
    input_path: String,
    page_numbers: Vec<u32>,
    angle: i32,
    output_path: String,
) -> Result<MergeResult, String> {
    let norm = ((angle % 360) + 360) % 360;
    if ![0, 90, 180, 270].contains(&norm) {
        return Err(format!("Angle must be multiple of 90, got {angle}"));
    }

    let path = PathBuf::from(&input_path);
    let mut doc = Document::load(&path).map_err(|e| format!("Cannot open PDF: {e}"))?;
    let pages: BTreeMap<u32, ObjectId> = doc.get_pages().into_iter().collect();
    let total = pages.len() as u32;

    for &p in &page_numbers {
        if p == 0 || p > total {
            return Err(format!("Page {p} out of range (1–{total})"));
        }
    }

    for &p in &page_numbers {
        if let Some(&pid) = pages.get(&p) {
            if let Ok(Object::Dictionary(dict)) = doc.get_object_mut(pid) {
                let cur = dict
                    .get(b"Rotate")
                    .ok()
                    .and_then(|o| o.as_i64().ok())
                    .unwrap_or(0) as i32;
                let new_rot = ((cur + norm) % 360 + 360) % 360;
                dict.set("Rotate", Object::Integer(new_rot as i64));
            }
        }
    }

    let out = PathBuf::from(&output_path);
    doc.save(&out).map_err(|e| format!("Save failed: {e}"))?;
    let page_count = doc.get_pages().len() as u32;

    Ok(MergeResult {
        output_path,
        page_count,
        file_size: file_size(&out),
    })
}

/// Compress a PDF with selectable level: "leger" | "moyen" | "agressif"
#[tauri::command]
pub async fn compress_pdf(
    input_path: String,
    output_path: String,
    level: Option<String>,
) -> Result<CompressResult, String> {
    let level = level.as_deref().unwrap_or("moyen");
    let in_path = PathBuf::from(&input_path);
    let original = file_size(&in_path);
    let mut doc = Document::load(&in_path).map_err(|e| format!("Cannot open PDF: {e}"))?;

    match level {
        "leger" => {
            doc.compress();
        }
        "agressif" => {
            doc.compress();
            doc.prune_objects();
            doc.renumber_objects();
            // Remove XMP metadata streams
            let info_ids: Vec<ObjectId> = doc
                .objects
                .iter()
                .filter_map(|(&id, obj)| {
                    if let Object::Stream(s) = obj {
                        let subtype = s.dict.get(b"Type").ok()
                            .and_then(|o| o.as_name().ok())
                            .map(|n| n.to_vec());
                        if subtype.as_deref() == Some(b"Metadata") {
                            return Some(id);
                        }
                    }
                    None
                })
                .collect();
            for id in info_ids {
                doc.objects.remove(&id);
            }
        }
        _ => {
            // "moyen" – default
            doc.compress();
            doc.prune_objects();
        }
    }

    let out = PathBuf::from(&output_path);
    doc.save(&out).map_err(|e| format!("Save failed: {e}"))?;
    let compressed = file_size(&out);
    let ratio = if original > 0 {
        (1.0 - compressed as f64 / original as f64) * 100.0
    } else {
        0.0
    };

    Ok(CompressResult {
        output_path,
        original_size: original,
        compressed_size: compressed,
        ratio,
    })
}

/// Compress an image file.
/// - JPEG : re-encodage lossy au niveau de qualité fourni (1–100)
/// - PNG  : re-encodage lossless avec niveau flate2 choisi selon quality :
///          quality >= 70 → Fast (Léger), 40–69 → Default (Moyen), < 40 → Best (Agressif)
#[tauri::command]
pub async fn compress_image(
    input_path: String,
    output_path: String,
    quality: u8,  // 1–100 ; pour PNG, utilisé comme proxy du niveau flate2
) -> Result<CompressResult, String> {
    let in_path  = PathBuf::from(&input_path);
    let out_path = PathBuf::from(&output_path);
    let original = file_size(&in_path);

    let img = image::open(&in_path)
        .map_err(|e| format!("Impossible d'ouvrir l'image : {e}"))?;

    let ext = out_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("jpg")
        .to_lowercase();

    match ext.as_str() {
        "jpg" | "jpeg" => {
            // Lossy JPEG re-encode at given quality (alpha → white)
            let rgb = img.to_rgb8();
            let mut buf = Vec::new();
            JpegEncoder::new_with_quality(&mut buf, quality)
                .write_image(rgb.as_raw(), rgb.width(), rgb.height(),
                    image::ExtendedColorType::Rgb8)
                .map_err(|e| format!("Erreur encodage JPEG : {e}"))?;
            std::fs::write(&out_path, &buf)
                .map_err(|e| format!("Écriture échouée : {e}"))?;
        }
        "png" => {
            // Lossless PNG : niveau flate2 déterminé par le proxy quality
            let compression = if quality >= 70 {
                CompressionType::Fast    // Léger  : gain modéré, rapide
            } else if quality >= 40 {
                CompressionType::Default // Moyen  : équilibré
            } else {
                CompressionType::Best    // Agressif : compression maximale
            };
            let rgba = img.to_rgba8();
            let mut buf = Vec::new();
            PngEncoder::new_with_quality(&mut buf, compression, FilterType::Adaptive)
                .write_image(rgba.as_raw(), rgba.width(), rgba.height(),
                    image::ExtendedColorType::Rgba8)
                .map_err(|e| format!("Erreur encodage PNG : {e}"))?;
            std::fs::write(&out_path, &buf)
                .map_err(|e| format!("Écriture échouée : {e}"))?;
        }
        other => {
            return Err(format!("Format de sortie non supporté : .{other} — utilisez .jpg ou .png"));
        }
    }

    let compressed = file_size(&out_path);
    let ratio = if original > 0 {
        (1.0 - compressed as f64 / original as f64) * 100.0
    } else {
        0.0
    };

    Ok(CompressResult {
        output_path,
        original_size: original,
        compressed_size: compressed,
        ratio,
    })
}

/// Clear all metadata from a PDF (remove the Info dictionary)
#[tauri::command]
pub async fn clear_metadata(
    input_path: String,
    output_path: String,
) -> Result<MergeResult, String> {
    let in_path = PathBuf::from(&input_path);
    let mut doc = Document::load(&in_path).map_err(|e| format!("Cannot open PDF: {e}"))?;

    // Remove Info reference from trailer
    doc.trailer.remove(b"Info");

    // Also remove any XMP metadata streams
    let xmp_ids: Vec<ObjectId> = doc
        .objects
        .iter()
        .filter_map(|(&id, obj)| {
            if let Object::Stream(s) = obj {
                let t = s.dict.get(b"Type").ok()
                    .and_then(|o| o.as_name().ok())
                    .map(|n| n.to_vec());
                if t.as_deref() == Some(b"Metadata") { Some(id) } else { None }
            } else { None }
        })
        .collect();
    for id in xmp_ids {
        doc.objects.remove(&id);
    }

    let out = PathBuf::from(&output_path);
    doc.save(&out).map_err(|e| format!("Save failed: {e}"))?;
    let page_count = doc.get_pages().len() as u32;

    Ok(MergeResult {
        output_path,
        page_count,
        file_size: file_size(&out),
    })
}

/// Write raw bytes (e.g. PNG rendered by the frontend) to a file on disk
#[tauri::command]
pub async fn write_bytes_to_path(path: String, data: Vec<u8>) -> Result<(), String> {
    std::fs::write(&path, &data).map_err(|e| format!("Write failed: {e}"))
}

/// Edit PDF metadata
#[tauri::command]
pub async fn edit_metadata(
    input_path: String,
    output_path: String,
    title: Option<String>,
    author: Option<String>,
    subject: Option<String>,
    creator: Option<String>,
) -> Result<MergeResult, String> {
    let in_path = PathBuf::from(&input_path);
    let mut doc = Document::load(&in_path).map_err(|e| format!("Cannot open PDF: {e}"))?;

    // Read existing info dict or create new one
    let existing_id = doc
        .trailer
        .get(b"Info")
        .ok()
        .and_then(|o| o.as_reference().ok());

    let mut info_dict = existing_id
        .and_then(|id| doc.get_object(id).ok())
        .and_then(|o| {
            if let Object::Dictionary(d) = o {
                Some(d.clone())
            } else {
                None
            }
        })
        .unwrap_or_default();

    if let Some(t) = title {
        if !t.is_empty() {
            info_dict.set("Title", string_obj(&t));
        }
    }
    if let Some(a) = author {
        if !a.is_empty() {
            info_dict.set("Author", string_obj(&a));
        }
    }
    if let Some(s) = subject {
        if !s.is_empty() {
            info_dict.set("Subject", string_obj(&s));
        }
    }
    if let Some(c) = creator {
        if !c.is_empty() {
            info_dict.set("Creator", string_obj(&c));
        }
    }

    let new_id = doc.add_object(Object::Dictionary(info_dict));
    doc.trailer.set("Info", Object::Reference(new_id));

    let out = PathBuf::from(&output_path);
    doc.save(&out).map_err(|e| format!("Save failed: {e}"))?;
    let page_count = doc.get_pages().len() as u32;

    Ok(MergeResult {
        output_path,
        page_count,
        file_size: file_size(&out),
    })
}

/// Split PDF into individual pages
#[tauri::command]
pub async fn split_pdf(
    input_path: String,
    output_dir: String,
) -> Result<SplitResult, String> {
    let in_path = PathBuf::from(&input_path);
    let doc = Document::load(&in_path).map_err(|e| format!("Cannot open PDF: {e}"))?;
    let stem = in_path.file_stem().and_then(|s| s.to_str()).unwrap_or("page");
    let total = doc.get_pages().len() as u32;
    let mut output_files = Vec::new();

    for p in 1..=total {
        let out_name = format!("{stem}_{p:03}.pdf");
        let out = PathBuf::from(&output_dir).join(&out_name);
        let bytes = extract_single_page_bytes(&doc, p)
            .map_err(|e| format!("Page {p}: {e}"))?;
        let mut page_doc = assemble_pages_from_bytes(vec![bytes])?;
        page_doc.save(&out).map_err(|e| format!("Save page {p}: {e}"))?;
        output_files.push(out.to_string_lossy().to_string());
    }

    Ok(SplitResult { output_files })
}

/// Convert images to PDF
#[tauri::command]
pub async fn images_to_pdf(
    image_paths: Vec<String>,
    output_path: String,
) -> Result<MergeResult, String> {
    if image_paths.is_empty() {
        return Err("No images provided".to_string());
    }

    let mut pages: Vec<Vec<u8>> = Vec::new();
    for p in &image_paths {
        let bytes = image_to_single_page_bytes(Path::new(p))
            .map_err(|e| format!("{}: {e}", p))?;
        pages.push(bytes);
    }

    let mut doc = assemble_pages_from_bytes(pages)?;
    let page_count = doc.get_pages().len() as u32;
    let out = PathBuf::from(&output_path);
    doc.save(&out).map_err(|e| format!("Save failed: {e}"))?;

    Ok(MergeResult {
        output_path,
        page_count,
        file_size: file_size(&out),
    })
}

// ─── Internal helpers ─────────────────────────────────────────────────────────

/// Render one page of a PDF document to a standalone single-page PDF (bytes)
fn extract_single_page_bytes(source: &Document, page_num: u32) -> Result<Vec<u8>, String> {
    let pages: BTreeMap<u32, ObjectId> = source.get_pages().into_iter().collect();
    let &page_id = pages.get(&page_num).ok_or(format!("Page {page_num} not found"))?;

    let mut new_doc = Document::with_version("1.5");

    // Deep-copy all objects reachable from this page
    let mut visited: std::collections::HashSet<ObjectId> = std::collections::HashSet::new();
    let new_page_id = deep_copy_object(&mut new_doc, source, page_id, &mut visited);

    // Fix the Parent reference in the copied page
    if let Ok(Object::Dictionary(dict)) = new_doc.get_object_mut(new_page_id) {
        dict.remove(b"Parent");
    }

    // Build pages tree
    let pages_id = new_doc.new_object_id();
    if let Ok(Object::Dictionary(dict)) = new_doc.get_object_mut(new_page_id) {
        dict.set("Parent", Object::Reference(pages_id));
    }

    let pages_dict = Dictionary::from_iter(vec![
        ("Type", Object::Name(b"Pages".to_vec())),
        ("Kids", Object::Array(vec![Object::Reference(new_page_id)])),
        ("Count", Object::Integer(1)),
    ]);
    new_doc.objects.insert(pages_id, Object::Dictionary(pages_dict));

    let catalog_id = new_doc.add_object(Object::Dictionary(Dictionary::from_iter(vec![
        ("Type", Object::Name(b"Catalog".to_vec())),
        ("Pages", Object::Reference(pages_id)),
    ])));
    new_doc.trailer.set("Root", Object::Reference(catalog_id));

    let mut buf = Vec::new();
    new_doc.save_to(&mut buf).map_err(|e| e.to_string())?;
    Ok(buf)
}

/// Deep-copy an object (and all objects it references) from source to target
fn deep_copy_object(
    target: &mut Document,
    source: &Document,
    id: ObjectId,
    visited: &mut std::collections::HashSet<ObjectId>,
) -> ObjectId {
    if visited.contains(&id) {
        // Find already-copied id in target (simplified: use same id)
        return id;
    }
    visited.insert(id);

    let obj = match source.get_object(id) {
        Ok(o) => o.clone(),
        Err(_) => return id,
    };

    // Walk the object, recursively copying referenced objects
    let copied = walk_and_copy(target, source, obj, visited);
    let new_id = target.add_object(copied);
    new_id
}

fn walk_and_copy(
    target: &mut Document,
    source: &Document,
    obj: Object,
    visited: &mut std::collections::HashSet<ObjectId>,
) -> Object {
    match obj {
        Object::Reference(id) => {
            let new_id = deep_copy_object(target, source, id, visited);
            Object::Reference(new_id)
        }
        Object::Array(arr) => {
            let new_arr = arr
                .into_iter()
                .map(|o| walk_and_copy(target, source, o, visited))
                .collect();
            Object::Array(new_arr)
        }
        Object::Dictionary(dict) => {
            let new_dict = dict
                .into_iter()
                .map(|(k, v)| (k, walk_and_copy(target, source, v, visited)))
                .collect();
            Object::Dictionary(new_dict)
        }
        Object::Stream(stream) => {
            let new_dict = stream
                .dict
                .into_iter()
                .map(|(k, v)| (k, walk_and_copy(target, source, v, visited)))
                .collect::<Dictionary>();
            Object::Stream(Stream::new(new_dict, stream.content))
        }
        other => other,
    }
}

/// Assemble a list of single-page PDF bytes into a merged document
fn assemble_pages_from_bytes(pages_bytes: Vec<Vec<u8>>) -> Result<Document, String> {
    let mut merged = Document::with_version("1.5");
    let mut page_ids: Vec<ObjectId> = Vec::new();

    for bytes in pages_bytes {
        let page_doc = Document::load_mem(&bytes).map_err(|e| e.to_string())?;
        let pages: BTreeMap<u32, ObjectId> = page_doc.get_pages().into_iter().collect();
        if let Some(&pid) = pages.get(&1) {
            let mut visited = std::collections::HashSet::new();
            let new_id = deep_copy_object(&mut merged, &page_doc, pid, &mut visited);
            page_ids.push(new_id);
        }
    }

    if page_ids.is_empty() {
        return Err("No pages to assemble".to_string());
    }

    // Build pages tree
    let pages_id = merged.new_object_id();
    for &pid in &page_ids {
        if let Ok(Object::Dictionary(dict)) = merged.get_object_mut(pid) {
            dict.set("Parent", Object::Reference(pages_id));
        }
    }

    let kids: Vec<Object> = page_ids.iter().map(|&id| Object::Reference(id)).collect();
    let pages_dict = Dictionary::from_iter(vec![
        ("Type", Object::Name(b"Pages".to_vec())),
        ("Kids", Object::Array(kids)),
        ("Count", Object::Integer(page_ids.len() as i64)),
    ]);
    merged.objects.insert(pages_id, Object::Dictionary(pages_dict));

    let catalog_id = merged.add_object(Object::Dictionary(Dictionary::from_iter(vec![
        ("Type", Object::Name(b"Catalog".to_vec())),
        ("Pages", Object::Reference(pages_id)),
    ])));
    merged.trailer.set("Root", Object::Reference(catalog_id));

    Ok(merged)
}

/// Convert an image file to a single-page PDF (bytes)
fn image_to_single_page_bytes(path: &Path) -> Result<Vec<u8>, String> {
    let img = image::open(path).map_err(|e| e.to_string())?;
    let (w, h) = (img.width(), img.height());

    let rgb = img.to_rgb8();
    let mut jpeg_bytes: Vec<u8> = Vec::new();
    DynamicImage::ImageRgb8(rgb)
        .write_to(&mut Cursor::new(&mut jpeg_bytes), ImageFormat::Jpeg)
        .map_err(|e| e.to_string())?;

    let mut doc = Document::with_version("1.5");

    let img_dict = Dictionary::from_iter(vec![
        ("Type", Object::Name(b"XObject".to_vec())),
        ("Subtype", Object::Name(b"Image".to_vec())),
        ("Width", Object::Integer(w as i64)),
        ("Height", Object::Integer(h as i64)),
        ("ColorSpace", Object::Name(b"DeviceRGB".to_vec())),
        ("BitsPerComponent", Object::Integer(8)),
        ("Filter", Object::Name(b"DCTDecode".to_vec())),
    ]);
    let img_stream = Stream::new(img_dict, jpeg_bytes);
    let img_id = doc.add_object(img_stream);

    let content = format!("q {w} 0 0 {h} 0 0 cm /Im0 Do Q");
    let content_id = doc.add_object(Stream::new(Dictionary::new(), content.into_bytes()));

    let mut xobjects = Dictionary::new();
    xobjects.set("Im0", Object::Reference(img_id));
    let mut resources = Dictionary::new();
    resources.set("XObject", Object::Dictionary(xobjects));

    let page_id = doc.add_object(Object::Dictionary(Dictionary::from_iter(vec![
        ("Type", Object::Name(b"Page".to_vec())),
        (
            "MediaBox",
            Object::Array(vec![
                Object::Integer(0),
                Object::Integer(0),
                Object::Integer(w as i64),
                Object::Integer(h as i64),
            ]),
        ),
        ("Contents", Object::Reference(content_id)),
        ("Resources", Object::Dictionary(resources)),
    ])));

    let pages_id = doc.new_object_id();
    if let Ok(Object::Dictionary(d)) = doc.get_object_mut(page_id) {
        d.set("Parent", Object::Reference(pages_id));
    }

    let pages_dict = Dictionary::from_iter(vec![
        ("Type", Object::Name(b"Pages".to_vec())),
        ("Kids", Object::Array(vec![Object::Reference(page_id)])),
        ("Count", Object::Integer(1)),
    ]);
    doc.objects.insert(pages_id, Object::Dictionary(pages_dict));

    let catalog_id = doc.add_object(Object::Dictionary(Dictionary::from_iter(vec![
        ("Type", Object::Name(b"Catalog".to_vec())),
        ("Pages", Object::Reference(pages_id)),
    ])));
    doc.trailer.set("Root", Object::Reference(catalog_id));

    let mut buf = Vec::new();
    doc.save_to(&mut buf).map_err(|e| e.to_string())?;
    Ok(buf)
}

// ─── New types ────────────────────────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct FormField {
    pub name: String,
    pub field_type: String,
    pub value: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct FieldUpdate {
    pub name: String,
    pub value: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct DiffLine {
    pub kind: String,
    pub content: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ComparePdfsResult {
    pub file_a: String,
    pub file_b: String,
    pub total_lines_a: usize,
    pub total_lines_b: usize,
    pub diff_count: usize,
    pub diff_lines: Vec<DiffLine>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct RedactRegion {
    pub page: u32,
    pub x_pct: f32,
    pub y_pct: f32,
    pub w_pct: f32,
    pub h_pct: f32,
}

// ─── New helpers ──────────────────────────────────────────────────────────────

fn parse_color(color: &str) -> (f32, f32, f32) {
    match color {
        "black"        => (0.0, 0.0, 0.0),
        "white"        => (1.0, 1.0, 1.0),
        "gray" | "grey"=> (0.5, 0.5, 0.5),
        "red"          => (0.75, 0.0, 0.0),
        "blue"         => (0.0, 0.0, 0.75),
        s if s.starts_with('#') && s.len() == 7 => {
            let r = u8::from_str_radix(&s[1..3], 16).unwrap_or(128) as f32 / 255.0;
            let g = u8::from_str_radix(&s[3..5], 16).unwrap_or(128) as f32 / 255.0;
            let b = u8::from_str_radix(&s[5..7], 16).unwrap_or(128) as f32 / 255.0;
            (r, g, b)
        }
        _ => (0.5, 0.5, 0.5),
    }
}

fn pdf_encode_string(s: &str) -> String {
    let mut out = String::new();
    for c in s.chars() {
        match c {
            '(' => out.push_str("\\("),
            ')' => out.push_str("\\)"),
            '\\' => out.push_str("\\\\"),
            c if c.is_ascii() => out.push(c),
            _ => {
                let b = c as u32;
                if b < 256 { out.push_str(&format!("\\{:03o}", b)); }
            }
        }
    }
    out
}

/// Inject a text overlay into a single-page PDF (bytes) and return new bytes.
fn embed_text_in_page(
    page_bytes: Vec<u8>,
    text: &str,
    x: f32, y: f32,
    font_size: f32,
    rotation_deg: f32,
    opacity: f32,
    r: f32, g: f32, b: f32,
) -> Result<Vec<u8>, String> {
    let mut doc = Document::load_mem(&page_bytes).map_err(|e| e.to_string())?;
    let pages: BTreeMap<u32, ObjectId> = doc.get_pages().into_iter().collect();
    let &page_id = pages.get(&1).ok_or("Page introuvable")?;

    let page_dict_clone = match doc.get_object(page_id).map_err(|e| e.to_string())? {
        Object::Dictionary(d) => d.clone(),
        _ => return Err("Page invalide".to_string()),
    };
    let mut new_page = page_dict_clone;

    // Resolve Resources
    let mut resources = match new_page.get(b"Resources").ok().cloned() {
        Some(Object::Reference(rid)) => doc.get_object(rid).ok()
            .and_then(|o| if let Object::Dictionary(d) = o { Some(d.clone()) } else { None })
            .unwrap_or_default(),
        Some(Object::Dictionary(d)) => d,
        _ => Dictionary::new(),
    };

    // Add ExtGState for opacity
    let gs_name = "PFWM_GS";
    let gs_obj = Object::Dictionary(Dictionary::from_iter(vec![
        ("Type", Object::Name(b"ExtGState".to_vec())),
        ("CA",   Object::Real(opacity as f32)),
        ("ca",   Object::Real(opacity as f32)),
    ]));
    let gs_id = doc.add_object(gs_obj);

    // Add Helvetica-Bold font
    let font_name = "PFWM_HV";
    let font_obj = Object::Dictionary(Dictionary::from_iter(vec![
        ("Type",     Object::Name(b"Font".to_vec())),
        ("Subtype",  Object::Name(b"Type1".to_vec())),
        ("BaseFont", Object::Name(b"Helvetica-Bold".to_vec())),
        ("Encoding", Object::Name(b"WinAnsiEncoding".to_vec())),
    ]));
    let font_id = doc.add_object(font_obj);

    // Merge into Resources.ExtGState
    let mut ext_gs = match resources.get(b"ExtGState").ok().cloned() {
        Some(Object::Reference(rid)) => doc.get_object(rid).ok()
            .and_then(|o| if let Object::Dictionary(d) = o { Some(d.clone()) } else { None })
            .unwrap_or_default(),
        Some(Object::Dictionary(d)) => d,
        _ => Dictionary::new(),
    };
    ext_gs.set(gs_name, Object::Reference(gs_id));
    resources.set("ExtGState", Object::Dictionary(ext_gs));

    // Merge into Resources.Font
    let mut fonts = match resources.get(b"Font").ok().cloned() {
        Some(Object::Reference(rid)) => doc.get_object(rid).ok()
            .and_then(|o| if let Object::Dictionary(d) = o { Some(d.clone()) } else { None })
            .unwrap_or_default(),
        Some(Object::Dictionary(d)) => d,
        _ => Dictionary::new(),
    };
    fonts.set(font_name, Object::Reference(font_id));
    resources.set("Font", Object::Dictionary(fonts));
    new_page.set("Resources", Object::Dictionary(resources));

    // Build text content stream (rotation matrix)
    let rad = rotation_deg.to_radians();
    let cos_r = rad.cos();
    let sin_r = rad.sin();

    let content = format!(
        "q\n/{gs} gs\nBT\n/{font} {size:.1} Tf\n{r:.3} {g:.3} {b:.3} rg\n{cos:.4} {sin:.4} {neg:.4} {cos:.4} {x:.1} {y:.1} Tm\n({text}) Tj\nET\nQ\n",
        gs   = gs_name,
        font = font_name,
        size = font_size,
        r = r, g = g, b = b,
        cos = cos_r, sin = sin_r, neg = -sin_r,
        x = x, y = y,
        text = pdf_encode_string(text),
    );
    let draw_id = doc.add_object(Stream::new(Dictionary::new(), content.into_bytes()));

    // Append to Contents
    let new_contents = match new_page.get(b"Contents").ok().cloned() {
        Some(Object::Reference(cid)) => Object::Array(vec![
            Object::Reference(cid), Object::Reference(draw_id),
        ]),
        Some(Object::Array(mut arr)) => {
            arr.push(Object::Reference(draw_id));
            Object::Array(arr)
        }
        _ => Object::Reference(draw_id),
    };
    new_page.set("Contents", new_contents);

    *doc.get_object_mut(page_id).map_err(|e| e.to_string())? = Object::Dictionary(new_page);

    let mut buf = Vec::new();
    doc.save_to(&mut buf).map_err(|e| e.to_string())?;
    Ok(buf)
}

/// Inject filled black rectangles into a single-page PDF (bytes).
fn embed_redact_rects_in_page(
    page_bytes: Vec<u8>,
    regions: &[RedactRegion],
) -> Result<Vec<u8>, String> {
    let mut doc = Document::load_mem(&page_bytes).map_err(|e| e.to_string())?;
    let pages: BTreeMap<u32, ObjectId> = doc.get_pages().into_iter().collect();
    let &page_id = pages.get(&1).ok_or("Page introuvable")?;

    let page_dict = match doc.get_object(page_id).map_err(|e| e.to_string())? {
        Object::Dictionary(d) => d.clone(),
        _ => return Err("Page invalide".to_string()),
    };
    let (pw, ph) = page_media_box(&page_dict);

    let mut rect_content = String::from("q\n0 0 0 rg\n");
    for reg in regions {
        let rx = reg.x_pct * pw;
        let ry = (1.0 - reg.y_pct - reg.h_pct) * ph;
        let rw = reg.w_pct * pw;
        let rh = reg.h_pct * ph;
        rect_content.push_str(&format!("{:.1} {:.1} {:.1} {:.1} re f\n", rx, ry, rw, rh));
    }
    rect_content.push_str("Q\n");

    let draw_id = doc.add_object(Stream::new(Dictionary::new(), rect_content.into_bytes()));

    let mut new_page = page_dict;
    let new_contents = match new_page.get(b"Contents").ok().cloned() {
        Some(Object::Reference(cid)) => Object::Array(vec![
            Object::Reference(cid), Object::Reference(draw_id),
        ]),
        Some(Object::Array(mut arr)) => {
            arr.push(Object::Reference(draw_id));
            Object::Array(arr)
        }
        _ => Object::Reference(draw_id),
    };
    new_page.set("Contents", new_contents);
    *doc.get_object_mut(page_id).map_err(|e| e.to_string())? = Object::Dictionary(new_page);

    let mut buf = Vec::new();
    doc.save_to(&mut buf).map_err(|e| e.to_string())?;
    Ok(buf)
}

/// Extract readable text from raw PDF content stream bytes.
fn extract_text_from_content_bytes(content: &[u8]) -> String {
    let mut result = String::new();
    let mut i = 0;
    let mut in_bt = false;

    while i < content.len() {
        while i < content.len() && content[i].is_ascii_whitespace() { i += 1; }
        if i >= content.len() { break; }

        if i + 1 < content.len() {
            let next_boundary = i + 2 >= content.len() || !content[i+2].is_ascii_alphanumeric();
            if &content[i..i+2] == b"BT" && next_boundary {
                in_bt = true; i += 2; continue;
            }
            if &content[i..i+2] == b"ET" && next_boundary {
                in_bt = false; result.push('\n'); i += 2; continue;
            }
        }

        if in_bt && content[i] == b'(' {
            i += 1;
            let mut s = Vec::new();
            let mut escaped = false;
            while i < content.len() {
                if escaped {
                    match content[i] {
                        b'n' => s.push(b'\n'),
                        b'r' => s.push(b'\r'),
                        b't' => s.push(b'\t'),
                        c    => s.push(c),
                    }
                    escaped = false;
                } else if content[i] == b'\\' {
                    escaped = true;
                } else if content[i] == b')' {
                    i += 1; break;
                } else {
                    s.push(content[i]);
                }
                i += 1;
            }
            let text: String = s.iter().filter_map(|&b| {
                if b >= 32 && b < 127 { Some(b as char) } else { None }
            }).collect();
            if !text.is_empty() { result.push_str(&text); result.push(' '); }
            continue;
        }
        i += 1;
    }
    result
}

fn extract_page_text(doc: &Document, page_id: ObjectId) -> String {
    match doc.get_page_content(page_id) {
        Ok(c) => extract_text_from_content_bytes(&c),
        Err(_) => String::new(),
    }
}

fn extract_all_text(doc: &Document) -> String {
    let pages: BTreeMap<u32, ObjectId> = doc.get_pages().into_iter().collect();
    let mut text = String::new();
    for (_, &pid) in &pages {
        text.push_str(&extract_page_text(doc, pid));
        text.push('\n');
    }
    text
}


fn simple_diff(lines_a: &[&str], lines_b: &[&str]) -> Vec<DiffLine> {
    let max = 120usize;
    let la: Vec<&str> = lines_a.iter().take(max).copied().collect();
    let lb: Vec<&str> = lines_b.iter().take(max).copied().collect();
    let m = la.len();
    let n = lb.len();

    // LCS dp table
    let mut dp = vec![vec![0u32; n + 1]; m + 1];
    for i in 1..=m {
        for j in 1..=n {
            if la[i-1].trim() == lb[j-1].trim() {
                dp[i][j] = dp[i-1][j-1] + 1;
            } else {
                dp[i][j] = dp[i-1][j].max(dp[i][j-1]);
            }
        }
    }

    // Iterative traceback
    let mut ops: Vec<DiffLine> = Vec::new();
    let (mut i, mut j) = (m, n);
    while i > 0 || j > 0 {
        if i > 0 && j > 0 && la[i-1].trim() == lb[j-1].trim() {
            ops.push(DiffLine { kind: "equal".into(),  content: la[i-1].to_string() });
            i -= 1; j -= 1;
        } else if j > 0 && (i == 0 || dp[i][j-1] >= dp[i-1][j]) {
            ops.push(DiffLine { kind: "add".into(),    content: lb[j-1].to_string() });
            j -= 1;
        } else {
            ops.push(DiffLine { kind: "remove".into(), content: la[i-1].to_string() });
            i -= 1;
        }
    }
    ops.reverse();
    ops
}

fn read_field_obj(doc: &Document, obj: &Object) -> Option<FormField> {
    let dict = match obj {
        Object::Reference(rid) => match doc.get_object(*rid).ok()? {
            Object::Dictionary(d) => d.clone(),
            _ => return None,
        },
        Object::Dictionary(d) => d.clone(),
        _ => return None,
    };

    let name = dict.get(b"T").ok().and_then(|o| match o {
        Object::String(bytes, _) => Some(String::from_utf8_lossy(bytes).to_string()),
        _ => None,
    }).unwrap_or_default();

    let ft = dict.get(b"FT").ok().and_then(|o| match o {
        Object::Name(n) => Some(n.clone()),
        _ => None,
    }).unwrap_or_default();

    let field_type = match ft.as_slice() {
        b"Tx"  => "text",
        b"Btn" => "checkbox",
        b"Ch"  => "select",
        _      => "unknown",
    }.to_string();

    let value = dict.get(b"V").ok().and_then(|o| match o {
        Object::String(bytes, _) => Some(String::from_utf8_lossy(bytes).to_string()),
        Object::Name(n)          => Some(String::from_utf8_lossy(n).to_string()),
        Object::Boolean(b)       => Some(b.to_string()),
        Object::Integer(n)       => Some(n.to_string()),
        _ => None,
    }).unwrap_or_default();

    Some(FormField { name, field_type, value })
}

fn collect_acroform_fields(doc: &Document) -> Vec<(String, ObjectId)> {
    let mut result = Vec::new();

    let catalog_id = match doc.trailer.get(b"Root").ok()
        .and_then(|o| o.as_reference().ok()) {
        Some(id) => id,
        None => return result,
    };
    let catalog = match doc.get_object(catalog_id).ok() {
        Some(Object::Dictionary(d)) => d.clone(),
        _ => return result,
    };
    let acroform = match catalog.get(b"AcroForm").ok().cloned() {
        Some(Object::Reference(rid)) => match doc.get_object(rid).ok() {
            Some(Object::Dictionary(d)) => d.clone(),
            _ => return result,
        },
        Some(Object::Dictionary(d)) => d,
        _ => return result,
    };
    let fields = match acroform.get(b"Fields").ok().cloned() {
        Some(Object::Array(arr)) => arr,
        _ => return result,
    };
    for obj in &fields {
        if let Object::Reference(rid) = obj {
            if let Ok(Object::Dictionary(dict)) = doc.get_object(*rid) {
                let name = dict.get(b"T").ok().and_then(|o| match o {
                    Object::String(bytes, _) => Some(String::from_utf8_lossy(bytes).to_string()),
                    _ => None,
                }).unwrap_or_default();
                if !name.is_empty() {
                    result.push((name, *rid));
                }
            }
        }
    }
    result
}



// ─── New commands ─────────────────────────────────────────────────────────────

/// Déverrouiller un PDF protégé — pur Rust via lopdf 0.40
#[tauri::command]
pub async fn unlock_pdf(
    input_path: String,
    output_path: String,
    password: String,
) -> Result<MergeResult, String> {
    let in_path  = PathBuf::from(&input_path);
    let out_path = PathBuf::from(&output_path);

    // Chargement avec ou sans mot de passe
    let mut doc = if !password.is_empty() {
        Document::load_with_password(&in_path, &password)
            .or_else(|_| Document::load(&in_path))
            .map_err(|e| format!("Impossible d'ouvrir le PDF : {e}\n\nVérifiez que le mot de passe est correct."))?
    } else {
        Document::load(&in_path)
            .map_err(|e| format!("Impossible d'ouvrir le PDF : {e}\n\nSi le fichier est chiffré, renseignez le mot de passe."))?
    };

    // Déchiffrement en place : tous les objets sont décryptés, l'état de chiffrement est supprimé
    if doc.is_encrypted() {
        if password.is_empty() {
            return Err("Ce PDF est protégé par un mot de passe.".into());
        }
        doc.decrypt(&password).map_err(|e| format!("Déchiffrement échoué : {e}\n\nMot de passe incorrect ?"))?;
    }

    let page_count = doc.get_pages().len() as u32;
    doc.save(&out_path).map_err(|e| format!("Sauvegarde : {e}"))?;

    Ok(MergeResult { output_path, page_count, file_size: file_size(&out_path) })
}

/// Chiffrer un PDF avec un mot de passe — pur Rust via lopdf 0.40 (RC4 128-bit)
#[tauri::command]
pub async fn protect_pdf(
    input_path: String,
    output_path: String,
    password: String,
) -> Result<MergeResult, String> {
    if password.trim().is_empty() {
        return Err("Le mot de passe ne peut pas être vide.".into());
    }

    let in_path  = PathBuf::from(&input_path);
    let out_path = PathBuf::from(&output_path);

    let mut doc = Document::load(&in_path)
        .map_err(|e| format!("Impossible d'ouvrir le PDF : {e}"))?;

    let page_count = doc.get_pages().len() as u32;

    // Création de l'état de chiffrement en empruntant doc immutablement dans un bloc séparé
    let enc_state = {
        use lopdf::EncryptionState;
        let version = EncryptionVersion::V2 {
            document:        &doc,
            owner_password:  &password,
            user_password:   &password,
            key_length:      128,
            permissions:     Permissions::all(),
        };
        EncryptionState::try_from(version).map_err(|e| format!("Préparation chiffrement : {e}"))?
    };

    // Application du chiffrement (emprunt mutable — le bloc ci-dessus est terminé)
    doc.encrypt(&enc_state).map_err(|e| format!("Chiffrement : {e}"))?;
    doc.save(&out_path).map_err(|e| format!("Sauvegarde : {e}"))?;

    Ok(MergeResult { output_path, page_count, file_size: file_size(&out_path) })
}

/// Ajouter un filigrane texte à toutes les pages d'un PDF
#[tauri::command]
pub async fn add_text_watermark(
    input_path: String,
    output_path: String,
    text: String,
    opacity: f32,
    font_size: f32,
    rotation: f32,
    color: String,
) -> Result<MergeResult, String> {
    let (r, g, b) = parse_color(&color);
    let in_path = PathBuf::from(&input_path);
    let source  = Document::load(&in_path).map_err(|e| format!("Impossible d'ouvrir : {e}"))?;
    let total   = source.get_pages().len() as u32;
    let mut pages_bytes: Vec<Vec<u8>> = Vec::new();

    for p in 1..=total {
        let page_bytes = extract_single_page_bytes(&source, p)?;

        // Read page dimensions for centering
        let page_doc = Document::load_mem(&page_bytes).map_err(|e| e.to_string())?;
        let pm: BTreeMap<u32, ObjectId> = page_doc.get_pages().into_iter().collect();
        let &pid = pm.get(&1).ok_or("Page introuvable")?;
        let pd   = match page_doc.get_object(pid) {
            Ok(Object::Dictionary(d)) => d.clone(),
            _ => Dictionary::new(),
        };
        let (pw, ph) = page_media_box(&pd);

        let stamped = embed_text_in_page(
            page_bytes, &text,
            pw / 2.0, ph / 2.0,
            font_size, rotation,
            opacity.clamp(0.0, 1.0),
            r, g, b,
        )?;
        pages_bytes.push(stamped);
    }

    let mut merged = assemble_pages_from_bytes(pages_bytes)?;
    let page_count = merged.get_pages().len() as u32;
    let out = PathBuf::from(&output_path);
    merged.save(&out).map_err(|e| format!("Sauvegarde : {e}"))?;
    Ok(MergeResult { output_path, page_count, file_size: file_size(&out) })
}

/// Ajouter des numéros de page à un PDF
#[tauri::command]
pub async fn add_page_numbers(
    input_path: String,
    output_path: String,
    position: String,
    font_size: f32,
    start_at: u32,
    prefix: String,
    suffix: String,
    color: String,
) -> Result<MergeResult, String> {
    let (r, g, b) = parse_color(&color);
    let in_path = PathBuf::from(&input_path);
    let source  = Document::load(&in_path).map_err(|e| format!("Impossible d'ouvrir : {e}"))?;
    let total   = source.get_pages().len() as u32;
    let mut pages_bytes: Vec<Vec<u8>> = Vec::new();

    for p in 1..=total {
        let page_bytes = extract_single_page_bytes(&source, p)?;

        let page_doc = Document::load_mem(&page_bytes).map_err(|e| e.to_string())?;
        let pm: BTreeMap<u32, ObjectId> = page_doc.get_pages().into_iter().collect();
        let &pid = pm.get(&1).ok_or("Page introuvable")?;
        let pd   = match page_doc.get_object(pid) {
            Ok(Object::Dictionary(d)) => d.clone(),
            _ => Dictionary::new(),
        };
        let (pw, ph) = page_media_box(&pd);
        let margin   = 24.0f32;
        let fs       = font_size.max(6.0);

        let (x, y) = match position.as_str() {
            "bottom-left"   => (margin, margin),
            "bottom-center" => (pw / 2.0, margin),
            "bottom-right"  => (pw - margin, margin),
            "top-left"      => (margin, ph - margin - fs),
            "top-center"    => (pw / 2.0, ph - margin - fs),
            "top-right"     => (pw - margin, ph - margin - fs),
            _               => (pw / 2.0, margin),
        };

        let page_num = start_at + p - 1;
        let label    = format!("{}{}{}", prefix, page_num, suffix);

        let numbered = embed_text_in_page(page_bytes, &label, x, y, fs, 0.0, 1.0, r, g, b)?;
        pages_bytes.push(numbered);
    }

    let mut merged = assemble_pages_from_bytes(pages_bytes)?;
    let page_count = merged.get_pages().len() as u32;
    let out = PathBuf::from(&output_path);
    merged.save(&out).map_err(|e| format!("Sauvegarde : {e}"))?;
    Ok(MergeResult { output_path, page_count, file_size: file_size(&out) })
}

/// Aplatir les champs de formulaire d'un PDF (retirer l'interactivité)
#[tauri::command]
pub async fn flatten_pdf(
    input_path: String,
    output_path: String,
) -> Result<MergeResult, String> {
    let in_path = PathBuf::from(&input_path);
    let mut doc = Document::load(&in_path).map_err(|e| format!("Impossible d'ouvrir : {e}"))?;

    // Remove AcroForm from catalog
    let catalog_id = doc.trailer
        .get(b"Root").ok()
        .and_then(|o| o.as_reference().ok())
        .ok_or("Pas de catalogue PDF")?;
    if let Ok(Object::Dictionary(cat)) = doc.get_object_mut(catalog_id) {
        cat.remove(b"AcroForm");
    }

    // For each page, remove Widget annotations
    let page_ids: Vec<ObjectId> = doc.get_pages().values().copied().collect();
    for page_id in page_ids {
        // Read annots without mutable borrow
        let annots_to_keep: Vec<Object> = {
            let pd = match doc.get_object(page_id) {
                Ok(Object::Dictionary(d)) => d.clone(),
                _ => continue,
            };
            let annots = match pd.get(b"Annots").ok().cloned() {
                Some(Object::Array(a)) => a,
                _ => continue,
            };
            annots.into_iter().filter(|a| {
                if let Object::Reference(rid) = a {
                    if let Ok(Object::Dictionary(ad)) = doc.get_object(*rid) {
                        if let Ok(Object::Name(sub)) = ad.get(b"Subtype") {
                            return sub != b"Widget";
                        }
                    }
                }
                true
            }).collect()
        };
        if let Ok(Object::Dictionary(pd)) = doc.get_object_mut(page_id) {
            pd.set("Annots", Object::Array(annots_to_keep));
        }
    }

    let page_count = doc.get_pages().len() as u32;
    let out = PathBuf::from(&output_path);
    doc.save(&out).map_err(|e| format!("Sauvegarde : {e}"))?;
    Ok(MergeResult { output_path, page_count, file_size: file_size(&out) })
}

/// Tenter de réparer un PDF endommagé en le rechargeant et en le rééditant
#[tauri::command]
pub async fn repair_pdf(
    input_path: String,
    output_path: String,
) -> Result<MergeResult, String> {
    let in_path = PathBuf::from(&input_path);

    let mut doc = match Document::load(&in_path) {
        Ok(d) => d,
        Err(e1) => {
            let bytes = std::fs::read(&in_path)
                .map_err(|e| format!("Lecture impossible : {e}"))?;
            Document::load_mem(&bytes)
                .map_err(|e2| format!("PDF trop endommagé pour être réparé : {e1} / {e2}"))?
        }
    };

    doc.compress();
    doc.prune_objects();
    doc.renumber_objects();

    let page_count = doc.get_pages().len() as u32;
    let out = PathBuf::from(&output_path);
    doc.save(&out).map_err(|e| format!("Sauvegarde : {e}"))?;
    Ok(MergeResult { output_path, page_count, file_size: file_size(&out) })
}

/// Extraire le texte d'un PDF et l'enregistrer en fichier .txt
#[tauri::command]
pub async fn pdf_to_text(
    input_path: String,
    output_path: String,
) -> Result<MergeResult, String> {
    let in_path = PathBuf::from(&input_path);
    let doc     = Document::load(&in_path).map_err(|e| format!("Impossible d'ouvrir : {e}"))?;
    let pages: BTreeMap<u32, ObjectId> = doc.get_pages().into_iter().collect();
    let total = pages.len() as u32;

    let mut full_text = String::new();
    for p in 1..=total {
        if let Some(&pid) = pages.get(&p) {
            let t = extract_page_text(&doc, pid);
            if !t.trim().is_empty() {
                full_text.push_str(&format!("--- Page {} ---\n{}\n\n", p, t));
            }
        }
    }

    let out = PathBuf::from(&output_path);
    std::fs::write(&out, &full_text).map_err(|e| format!("Écriture : {e}"))?;
    Ok(MergeResult { output_path, page_count: total, file_size: file_size(&out) })
}

/// Comparer deux PDFs et retourner les différences ligne par ligne
#[tauri::command]
pub async fn compare_pdfs(
    path_a: String,
    path_b: String,
) -> Result<ComparePdfsResult, String> {
    let doc_a = Document::load(PathBuf::from(&path_a)).map_err(|e| format!("Fichier A : {e}"))?;
    let doc_b = Document::load(PathBuf::from(&path_b)).map_err(|e| format!("Fichier B : {e}"))?;

    let text_a = extract_all_text(&doc_a);
    let text_b = extract_all_text(&doc_b);

    let lines_a: Vec<&str> = text_a.lines().filter(|l| !l.trim().is_empty()).collect();
    let lines_b: Vec<&str> = text_b.lines().filter(|l| !l.trim().is_empty()).collect();

    let diff_lines = simple_diff(&lines_a, &lines_b);
    let diff_count = diff_lines.iter().filter(|l| l.kind != "equal").count();

    Ok(ComparePdfsResult {
        file_a: path_a,
        file_b: path_b,
        total_lines_a: lines_a.len(),
        total_lines_b: lines_b.len(),
        diff_count,
        diff_lines,
    })
}

/// Masquer des zones d'un PDF avec des rectangles noirs
#[tauri::command]
pub async fn redact_pdf_areas(
    input_path: String,
    output_path: String,
    regions: Vec<RedactRegion>,
) -> Result<MergeResult, String> {
    let in_path = PathBuf::from(&input_path);
    let source  = Document::load(&in_path).map_err(|e| format!("Impossible d'ouvrir : {e}"))?;
    let total   = source.get_pages().len() as u32;
    let mut pages_bytes: Vec<Vec<u8>> = Vec::new();

    for p in 1..=total {
        let page_bytes = extract_single_page_bytes(&source, p)?;
        let page_regions: Vec<RedactRegion> = regions.iter()
            .filter(|r| r.page == p)
            .cloned()
            .collect();

        if page_regions.is_empty() {
            pages_bytes.push(page_bytes);
        } else {
            let redacted = embed_redact_rects_in_page(page_bytes, &page_regions)?;
            pages_bytes.push(redacted);
        }
    }

    let mut merged = assemble_pages_from_bytes(pages_bytes)?;
    let page_count = merged.get_pages().len() as u32;
    let out = PathBuf::from(&output_path);
    merged.save(&out).map_err(|e| format!("Sauvegarde : {e}"))?;
    Ok(MergeResult { output_path, page_count, file_size: file_size(&out) })
}

/// Lire les champs de formulaire d'un PDF
#[tauri::command]
pub async fn get_form_fields(input_path: String) -> Result<Vec<FormField>, String> {
    let doc = Document::load(PathBuf::from(&input_path))
        .map_err(|e| format!("Impossible d'ouvrir : {e}"))?;

    let catalog_id = doc.trailer
        .get(b"Root").ok()
        .and_then(|o| o.as_reference().ok())
        .ok_or("Pas de catalogue")?;
    let catalog = match doc.get_object(catalog_id).ok() {
        Some(Object::Dictionary(d)) => d.clone(),
        _ => return Ok(vec![]),
    };
    let acroform = match catalog.get(b"AcroForm").ok().cloned() {
        Some(Object::Reference(rid)) => match doc.get_object(rid).ok() {
            Some(Object::Dictionary(d)) => d.clone(),
            _ => return Ok(vec![]),
        },
        Some(Object::Dictionary(d)) => d,
        _ => return Ok(vec![]),
    };
    let fields = match acroform.get(b"Fields").ok().cloned() {
        Some(Object::Array(arr)) => arr,
        _ => return Ok(vec![]),
    };

    let result = fields.iter()
        .filter_map(|obj| read_field_obj(&doc, obj))
        .filter(|f| !f.name.is_empty())
        .collect();

    Ok(result)
}

/// Remplir les champs de formulaire d'un PDF
#[tauri::command]
pub async fn fill_form_fields(
    input_path: String,
    output_path: String,
    fields: Vec<FieldUpdate>,
) -> Result<MergeResult, String> {
    let in_path = PathBuf::from(&input_path);
    let mut doc = Document::load(&in_path).map_err(|e| format!("Impossible d'ouvrir : {e}"))?;

    let field_ids = collect_acroform_fields(&doc);
    let update_map: std::collections::HashMap<&str, &str> = fields.iter()
        .map(|f| (f.name.as_str(), f.value.as_str()))
        .collect();

    for (name, oid) in &field_ids {
        if let Some(&val) = update_map.get(name.as_str()) {
            if let Ok(Object::Dictionary(dict)) = doc.get_object_mut(*oid) {
                dict.set("V", string_obj(val));
            }
        }
    }

    let page_count = doc.get_pages().len() as u32;
    let out = PathBuf::from(&output_path);
    doc.save(&out).map_err(|e| format!("Sauvegarde : {e}"))?;
    Ok(MergeResult { output_path, page_count, file_size: file_size(&out) })
}

/// Vérifie la disponibilité de LibreOffice sur le système.
/// Retourne le chemin trouvé, ou `None` si absent.
#[tauri::command]
pub async fn check_libreoffice() -> Option<String> {
    find_libreoffice()
}

fn find_libreoffice() -> Option<String> {
    let candidates: Vec<String> = if cfg!(target_os = "windows") {
        vec![
            "soffice".into(),
            r"C:\Program Files\LibreOffice\program\soffice.exe".into(),
            r"C:\Program Files (x86)\LibreOffice\program\soffice.exe".into(),
        ]
    } else if cfg!(target_os = "macos") {
        vec![
            "soffice".into(),
            "/Applications/LibreOffice.app/Contents/MacOS/soffice".into(),
        ]
    } else {
        vec![
            "soffice".into(),
            "libreoffice".into(),
            "/usr/bin/soffice".into(),
            "/usr/bin/libreoffice".into(),
            "/opt/libreoffice/program/soffice".into(),
        ]
    };
    for c in candidates {
        if std::process::Command::new(&c)
            .arg("--version")
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
        { return Some(c); }
    }
    None
}

/// Convertir un fichier Office/TXT en PDF via LibreOffice
#[tauri::command]
pub async fn office_to_pdf(
    input_path: String,
    output_path: String,
) -> Result<MergeResult, String> {
    let soffice = find_libreoffice().ok_or_else(||
        "LibreOffice requis pour cette conversion.\n\nInstallez LibreOffice : https://www.libreoffice.org".to_string()
    )?;

    let out_path = PathBuf::from(&output_path);
    let out_dir  = out_path.parent()
        .ok_or("Dossier de sortie invalide")?
        .to_string_lossy()
        .to_string();

    let status = std::process::Command::new(&soffice)
        .args(["--headless", "--convert-to", "pdf", "--outdir", &out_dir, &input_path])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map_err(|e| format!("Erreur LibreOffice : {e}"))?;

    if !status.success() {
        return Err("LibreOffice n'a pas pu convertir ce document.".into());
    }

    let in_stem = PathBuf::from(&input_path)
        .file_stem().and_then(|s| s.to_str())
        .unwrap_or("output").to_string();
    let generated = PathBuf::from(&out_dir).join(format!("{}.pdf", in_stem));

    if generated != out_path {
        std::fs::rename(&generated, &out_path)
            .or_else(|_| std::fs::copy(&generated, &out_path).map(|_| ()))
            .map_err(|e| format!("Déplacement échoué : {e}"))?;
        let _ = std::fs::remove_file(&generated);
    }

    Ok(MergeResult { output_path, page_count: 0, file_size: file_size(&out_path) })
}

/// Convertir un PDF vers un format Office (docx, odt, xlsx, pptx) ou TXT
#[tauri::command]
pub async fn pdf_to_office_format(
    input_path: String,
    output_path: String,
    format: String,
) -> Result<MergeResult, String> {
    // TXT : extraction native lopdf
    if format == "txt" {
        return pdf_to_text(input_path, output_path).await;
    }

    let soffice = find_libreoffice().ok_or_else(||
        "LibreOffice requis pour cette conversion.\n\nInstallez LibreOffice : https://www.libreoffice.org".to_string()
    )?;

    let lo_format = match format.as_str() {
        "docx" => "docx",
        "odt"  => "odt",
        "xlsx" => "xlsx",
        "pptx" => "pptx",
        other  => return Err(format!("Format non supporté : {other}")),
    };

    let out_path = PathBuf::from(&output_path);
    let out_dir  = out_path.parent()
        .ok_or("Dossier de sortie invalide")?
        .to_string_lossy()
        .to_string();

    let status = std::process::Command::new(&soffice)
        .args(["--headless", "--convert-to", lo_format, "--outdir", &out_dir, &input_path])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map_err(|e| format!("Erreur LibreOffice : {e}"))?;

    if !status.success() {
        return Err("LibreOffice n'a pas pu convertir ce PDF.".into());
    }

    let in_stem = PathBuf::from(&input_path)
        .file_stem().and_then(|s| s.to_str())
        .unwrap_or("output").to_string();
    let generated = PathBuf::from(&out_dir).join(format!("{}.{}", in_stem, lo_format));

    if generated != out_path {
        std::fs::rename(&generated, &out_path)
            .or_else(|_| std::fs::copy(&generated, &out_path).map(|_| ()))
            .map_err(|e| format!("Déplacement échoué : {e}"))?;
        let _ = std::fs::remove_file(&generated);
    }

    Ok(MergeResult { output_path, page_count: 0, file_size: file_size(&out_path) })
}

/// Convertir un fichier HTML en PDF — pur Rust via printpdf 0.9 (zéro dépendance externe)
#[tauri::command]
pub async fn html_to_pdf(
    input_path: String,
    output_path: String,
) -> Result<MergeResult, String> {
    let html = std::fs::read_to_string(&input_path)
        .map_err(|e| format!("Lecture du fichier HTML : {e}"))?;
    let bytes = html_to_pdf_bytes_internal(&html)?;
    let out = PathBuf::from(&output_path);
    std::fs::write(&out, &bytes).map_err(|e| format!("Écriture : {e}"))?;
    let page_count = Document::load(&out)
        .map(|d| d.get_pages().len() as u32).unwrap_or(0);
    Ok(MergeResult { output_path, page_count, file_size: file_size(&out) })
}

/// Convertir une chaîne HTML en PDF (utilisé après mammoth.js pour DOCX→PDF)
#[tauri::command]
pub async fn html_str_to_pdf(
    html: String,
    output_path: String,
) -> Result<MergeResult, String> {
    let bytes = html_to_pdf_bytes_internal(&html)?;
    let out = PathBuf::from(&output_path);
    std::fs::write(&out, &bytes).map_err(|e| format!("Écriture : {e}"))?;
    Ok(MergeResult { output_path, page_count: 0, file_size: file_size(&out) })
}

// ─── Signature ────────────────────────────────────────────────────────────────

/// Embed a drawn signature (PNG bytes from canvas) on a given page of a PDF
#[tauri::command]
pub async fn add_signature(
    input_path: String,
    output_path: String,
    page: u32,
    image_data: Vec<u8>,
    x_pct: f32,  // 0.0–1.0, from left edge
    y_pct: f32,  // 0.0–1.0, from top edge (screen coords → converted to PDF bottom-origin)
    w_pct: f32,  // 0.0–1.0, signature width as fraction of page width
) -> Result<MergeResult, String> {
    // Convert PNG to JPEG, compositing alpha on white
    let img = image::load_from_memory(&image_data)
        .map_err(|e| format!("Signature invalide : {e}"))?;
    let (img_w, img_h) = (img.width(), img.height());
    let rgba = img.to_rgba8();

    let mut rgb_buf = vec![0u8; (img_w * img_h * 3) as usize];
    for (i, pixel) in rgba.pixels().enumerate() {
        let a = pixel[3] as f32 / 255.0;
        rgb_buf[i * 3]     = (pixel[0] as f32 * a + 255.0 * (1.0 - a)) as u8;
        rgb_buf[i * 3 + 1] = (pixel[1] as f32 * a + 255.0 * (1.0 - a)) as u8;
        rgb_buf[i * 3 + 2] = (pixel[2] as f32 * a + 255.0 * (1.0 - a)) as u8;
    }
    let rgb_img = image::RgbImage::from_raw(img_w, img_h, rgb_buf)
        .ok_or("Erreur interne lors de la conversion de l'image")?;

    let mut jpeg_bytes = Vec::new();
    DynamicImage::ImageRgb8(rgb_img)
        .write_to(&mut Cursor::new(&mut jpeg_bytes), ImageFormat::Jpeg)
        .map_err(|e| format!("Conversion JPEG : {e}"))?;

    // Load source PDF
    let in_path = PathBuf::from(&input_path);
    let source = Document::load(&in_path)
        .map_err(|e| format!("Impossible d'ouvrir le PDF : {e}"))?;
    let page_total = source.get_pages().len() as u32;

    if page == 0 || page > page_total {
        return Err(format!("Page {} hors limites (1–{})", page, page_total));
    }

    // Process each page, embed signature on the target page
    let mut pages_bytes: Vec<Vec<u8>> = Vec::new();
    for p in 1..=page_total {
        let page_bytes = extract_single_page_bytes(&source, p)?;
        if p == page {
            let signed = embed_sig_in_page(page_bytes, jpeg_bytes.clone(), img_w, img_h, x_pct, y_pct, w_pct)?;
            pages_bytes.push(signed);
        } else {
            pages_bytes.push(page_bytes);
        }
    }

    let mut merged = assemble_pages_from_bytes(pages_bytes)?;
    let page_count = merged.get_pages().len() as u32;
    let out = PathBuf::from(&output_path);
    merged.save(&out).map_err(|e| format!("Sauvegarde échouée : {e}"))?;

    Ok(MergeResult {
        output_path,
        page_count,
        file_size: file_size(&out),
    })
}

fn page_media_box(page_dict: &Dictionary) -> (f32, f32) {
    let default = (595.0_f32, 842.0_f32);
    let arr = match page_dict.get(b"MediaBox").ok() {
        Some(Object::Array(a)) if a.len() >= 4 => a,
        _ => return default,
    };
    let nums: Vec<f32> = arr
        .iter()
        .filter_map(|o| match o {
            Object::Integer(n) => Some(*n as f32),
            Object::Real(n) => Some(*n as f32),
            _ => None,
        })
        .collect();
    if nums.len() >= 4 {
        (nums[2] - nums[0], nums[3] - nums[1])
    } else {
        default
    }
}

fn embed_sig_in_page(
    page_bytes: Vec<u8>,
    jpeg_bytes: Vec<u8>,
    img_w: u32,
    img_h: u32,
    x_pct: f32,
    y_pct: f32,
    w_pct: f32,
) -> Result<Vec<u8>, String> {
    let mut doc = Document::load_mem(&page_bytes).map_err(|e| e.to_string())?;
    let pages: BTreeMap<u32, ObjectId> = doc.get_pages().into_iter().collect();
    let &page_id = pages.get(&1).ok_or("Page introuvable")?;

    // Clone page dict to avoid borrow conflicts
    let page_dict_clone = match doc.get_object(page_id).map_err(|e| e.to_string())? {
        Object::Dictionary(d) => d.clone(),
        _ => return Err("Objet page invalide".to_string()),
    };

    // Compute absolute position from MediaBox + percentages
    let (pw, ph) = page_media_box(&page_dict_clone);
    let sw = (w_pct * pw).max(4.0).min(pw);
    let sh = sw * (img_h as f32 / img_w.max(1) as f32);
    // Convert from top-origin (screen) to PDF bottom-origin
    let x = (x_pct * pw).max(0.0).min(pw - sw);
    let y = ((1.0 - y_pct) * ph - sh).max(0.0).min(ph - sh);

    // Add image XObject to doc
    let img_dict = Dictionary::from_iter(vec![
        ("Type", Object::Name(b"XObject".to_vec())),
        ("Subtype", Object::Name(b"Image".to_vec())),
        ("Width", Object::Integer(img_w as i64)),
        ("Height", Object::Integer(img_h as i64)),
        ("ColorSpace", Object::Name(b"DeviceRGB".to_vec())),
        ("BitsPerComponent", Object::Integer(8)),
        ("Filter", Object::Name(b"DCTDecode".to_vec())),
    ]);
    let img_id = doc.add_object(Stream::new(img_dict, jpeg_bytes));

    // Build updated page dict
    let mut new_page = page_dict_clone;

    // Resolve + update Resources.XObject
    let mut resources = match new_page.get(b"Resources").ok().cloned() {
        Some(Object::Reference(rid)) => doc
            .get_object(rid)
            .ok()
            .and_then(|o| if let Object::Dictionary(d) = o { Some(d.clone()) } else { None })
            .unwrap_or_default(),
        Some(Object::Dictionary(d)) => d,
        _ => Dictionary::new(),
    };
    let mut xobjects = match resources.get(b"XObject").ok().cloned() {
        Some(Object::Reference(rid)) => doc
            .get_object(rid)
            .ok()
            .and_then(|o| if let Object::Dictionary(d) = o { Some(d.clone()) } else { None })
            .unwrap_or_default(),
        Some(Object::Dictionary(d)) => d,
        _ => Dictionary::new(),
    };
    xobjects.set("PFSig", Object::Reference(img_id));
    resources.set("XObject", Object::Dictionary(xobjects));
    new_page.set("Resources", Object::Dictionary(resources));

    // Create draw instruction stream
    let draw_cmd = format!("q {} 0 0 {} {} {} cm /PFSig Do Q\n", sw, sh, x, y);
    let draw_id = doc.add_object(Stream::new(Dictionary::new(), draw_cmd.into_bytes()));

    // Append to Contents
    let new_contents = match new_page.get(b"Contents").ok().cloned() {
        Some(Object::Reference(cid)) => Object::Array(vec![
            Object::Reference(cid),
            Object::Reference(draw_id),
        ]),
        Some(Object::Array(mut arr)) => {
            arr.push(Object::Reference(draw_id));
            Object::Array(arr)
        }
        _ => Object::Reference(draw_id),
    };
    new_page.set("Contents", new_contents);

    // Write back
    *doc.get_object_mut(page_id).map_err(|e| e.to_string())? = Object::Dictionary(new_page);

    let mut buf = Vec::new();
    doc.save_to(&mut buf).map_err(|e| e.to_string())?;
    Ok(buf)
}

// ═══════════════════════════════════════════════════════════════════════════════
// ─── Conversion de documents embarquée (zéro dépendance système) ──────────────
// ═══════════════════════════════════════════════════════════════════════════════

// ─── Helpers internes ─────────────────────────────────────────────────────────

/// Convertit du HTML en bytes PDF via printpdf 0.9 (moteur azul-layout, feature "html" par défaut)
fn html_to_pdf_bytes_internal(html: &str) -> Result<Vec<u8>, String> {
    use printpdf::{PdfDocument, GeneratePdfOptions, PdfSaveOptions, PdfWarnMsg, Base64OrRaw};

    let images: std::collections::BTreeMap<String, Base64OrRaw> = std::collections::BTreeMap::new();
    let fonts:  std::collections::BTreeMap<String, Base64OrRaw> = std::collections::BTreeMap::new();
    let options = GeneratePdfOptions {
        page_width:    Some(210.0),  // A4 largeur mm
        page_height:   Some(297.0),  // A4 hauteur mm
        margin_top:    Some(15.0),
        margin_right:  Some(15.0),
        margin_bottom: Some(15.0),
        margin_left:   Some(15.0),
        ..Default::default()
    };
    let mut warnings: Vec<PdfWarnMsg> = Vec::new();

    let doc = PdfDocument::from_html(html, &images, &fonts, &options, &mut warnings)
        .map_err(|e| format!("Conversion HTML→PDF : {e}"))?;

    Ok(doc.save(&PdfSaveOptions::default(), &mut warnings))
}
