//! Turning a PDF into the plain text `learn` saves for a source, using `pdf-extract`.

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExtractedPdf {
    pub text: String,
    pub text_length: usize,
}

/// Extracts the text layer of `pdf` using pure-Rust `pdf-extract`, with `[page N]` markers.
pub fn pdf_to_text(pdf: &[u8]) -> Result<ExtractedPdf, String> {
    let pages = pdf_extract::extract_text_from_mem_by_pages(pdf).map_err(|e| e.to_string())?;
    let trimmed: Vec<&str> = pages.iter().map(|p| p.trim()).collect();
    let text_length = trimmed.iter().map(|p| p.chars().count()).sum();
    let text = trimmed
        .iter()
        .enumerate()
        .map(|(i, p)| format!("[page {}]\n{p}", i + 1).trim().to_string())
        .collect::<Vec<_>>()
        .join("\n\n");
    Ok(ExtractedPdf { text, text_length })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_invalid_pdf_bytes() {
        assert!(pdf_to_text(b"not a pdf").is_err());
    }

    #[test]
    fn extracts_text_from_minimal_pdf() {
        let mut pdf = Vec::from(&b"%PDF-1.4\n"[..]);
        let stream = "BT /F1 12 Tf 72 720 Td (Hello PDF World) Tj ET";
        let stream_obj = format!(
            "4 0 obj << /Length {} >> stream\n{stream}\nendstream endobj\n",
            stream.len()
        );
        let objects = [
            "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
            "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
            "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n",
            &stream_obj,
            "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> endobj\n",
        ];
        let mut offsets = Vec::new();
        for obj in objects {
            offsets.push(pdf.len());
            pdf.extend_from_slice(obj.as_bytes());
        }
        let xref_start = pdf.len();
        pdf.extend_from_slice(b"xref\n0 6\n0000000000 65535 f \n");
        for off in offsets {
            pdf.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
        }
        pdf.extend_from_slice(
            format!("trailer << /Size 6 /Root 1 0 R >>\nstartxref\n{xref_start}\n%%EOF\n")
                .as_bytes(),
        );
        let extracted = pdf_to_text(&pdf).unwrap();
        assert!(extracted.text.contains("Hello PDF World"));
        assert!(extracted.text_length >= 15);
    }
}
