import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  isScannedPageText,
  normalizeExtractedText,
  type PageExtractionInput,
} from './chunking';

// Bundle the worker directly with Vite so it always matches the installed pdfjs-dist version on Netlify.
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ExtractedPdfPage extends PageExtractionInput {
  isScanned: boolean;
}

export interface PdfExtractionResult {
  title: string;
  fileName: string;
  pageCount: number;
  pages: ExtractedPdfPage[];
  scannedPages: number[];
}

export interface PdfExtractionProgress {
  currentPage: number;
  totalPages: number;
}

export interface RenderedPdfPageImage {
  page: number;
  mimeType: 'image/jpeg';
  base64: string;
}

const MAX_OCR_IMAGE_DIMENSION = 1100;
const OCR_JPEG_QUALITY = 0.72;

function extractTextFromItems(
  items: ReadonlyArray<{ str?: string; hasEOL?: boolean }>,
): string {
  let out = '';
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    out += item.str;
    out += item.hasEOL ? '\n' : ' ';
  }
  return normalizeExtractedText(out);
}

export async function extractPdfInBrowser(
  file: File,
  onProgress?: (progress: PdfExtractionProgress) => void,
): Promise<PdfExtractionResult> {
  if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
    throw new Error('Only PDF files are supported.');
  }

  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });

  let pdfDocument: pdfjsLib.PDFDocumentProxy;
  try {
    pdfDocument = await loadingTask.promise;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unable to parse PDF.';
    if (msg.toLowerCase().includes('password')) {
      throw new Error('This PDF is password-protected. Remove the password and upload again.');
    }
    throw new Error(`Could not read PDF file: ${msg}`);
  }

  try {
    const pageCount = pdfDocument.numPages;
    if (pageCount === 0) {
      throw new Error('This PDF has zero pages.');
    }

    const pages: ExtractedPdfPage[] = [];
    const scannedPages: number[] = [];

    for (let pageNum = 1; pageNum <= pageCount; pageNum += 1) {
      const page = await pdfDocument.getPage(pageNum);
      const textContent = await page.getTextContent();
      const text = extractTextFromItems(
        textContent.items as ReadonlyArray<{ str?: string; hasEOL?: boolean }>,
      );
      const scanned = isScannedPageText(text);
      if (scanned) {
        scannedPages.push(pageNum);
      }
      pages.push({ page: pageNum, text, isScanned: scanned });
      page.cleanup();
      onProgress?.({ currentPage: pageNum, totalPages: pageCount });
    }

    return {
      title: file.name.replace(/\.pdf$/i, '').trim() || file.name,
      fileName: file.name,
      pageCount,
      pages,
      scannedPages,
    };
  } finally {
    await loadingTask.destroy();
  }
}

export async function renderPdfPagesToImages(
  file: File,
  pageNumbers: readonly number[],
): Promise<RenderedPdfPageImage[]> {
  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
  const pdfDocument = await loadingTask.promise;

  try {
    const images: RenderedPdfPageImage[] = [];

    for (const pageNum of pageNumbers) {
      if (pageNum < 1 || pageNum > pdfDocument.numPages) {
        continue;
      }
      const page = await pdfDocument.getPage(pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const longestSide = Math.max(baseViewport.width, baseViewport.height, 1);
      const scale = Math.min(2.0, MAX_OCR_IMAGE_DIMENSION / longestSide);
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const context = canvas.getContext('2d');
      if (!context) {
        page.cleanup();
        throw new Error('Browser canvas 2D context is unavailable for OCR rendering.');
      }

      context.fillStyle = '#FFFFFF';
      context.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({
        canvas,
        canvasContext: context,
        viewport,
      }).promise;

      const dataUrl = canvas.toDataURL('image/jpeg', OCR_JPEG_QUALITY);
      const base64 = dataUrl.slice('data:image/jpeg;base64,'.length);
      images.push({
        page: pageNum,
        mimeType: 'image/jpeg',
        base64,
      });

      canvas.width = 0;
      canvas.height = 0;
      page.cleanup();
    }

    return images;
  } finally {
    await loadingTask.destroy();
  }
}
