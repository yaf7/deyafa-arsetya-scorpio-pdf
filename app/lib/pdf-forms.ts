import {
  PDFArray,
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFFont,
  PDFName,
  PDFOptionList,
  PDFRadioGroup,
  PDFRef,
  PDFTextField,
  rgb,
  StandardFonts,
} from 'pdf-lib';

export type FormFieldType = 'text' | 'textarea' | 'checkbox' | 'dropdown' | 'radio';

export interface FormFieldItem {
  id: string;
  name: string; // Nama field / group (untuk radio)
  type: FormFieldType;
  pageNum: number; // 1-indexed
  x: number; // normalized 0..1 dari kiri visual
  y: number; // normalized 0..1 dari atas visual
  width: number; // normalized 0..1
  height: number; // normalized 0..1
  value: string; // Untuk text, textarea, dropdown, dan nilai terpilih untuk group radio
  checked: boolean; // Untuk checkbox
  options: string[]; // Untuk dropdown
  optionValue: string; // Untuk radio: label/nilai opsi widget ini
  fontSize: number; // pt (default 11)
  borderColorHex: string;
  backgroundColorHex: string;
  textColorHex: string;
  readOnly: boolean;
  isExisting: boolean;
  originalFieldName?: string;
  originalWidgetIndex?: number;
}

export interface FormPdfPageItem {
  pageNum: number;
  width: number;
  height: number;
  aspectRatio: number;
  previewUrl: string;
  thumbnailUrl: string;
}

export interface InspectPdfFormsResult {
  file: File;
  fileName: string;
  fileSize: number;
  totalPages: number;
  pages: FormPdfPageItem[];
  fields: FormFieldItem[];
  existingFieldNames: string[];
}

export interface SavePdfFormsResult {
  blob: Blob;
  fileName: string;
  fileSize: number;
  totalPages: number;
  totalFieldsCount: number;
  flattened: boolean;
}

let pdfjsLibPromise: Promise<typeof import('pdfjs-dist')> | null = null;

export async function getPdfjs() {
  if (typeof window === 'undefined') {
    throw new Error('Formulir PDF hanya dapat dijalankan di lingkungan peramban (browser).');
  }

  if (!pdfjsLibPromise) {
    pdfjsLibPromise = import('pdfjs-dist').then((pdfjs) => {
      if (typeof window !== 'undefined') {
        const workerUrl = `${window.location.origin}/pdf.worker.min.mjs`;
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
      }
      return pdfjs;
    });
  }

  return pdfjsLibPromise;
}

export function formatBytes(bytes: number, decimals = 1): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(Math.abs(bytes)) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
}

export function stripPdfExtension(fileName: string): string {
  return fileName.replace(/\.pdf$/i, '');
}

export function sanitizePdfFilename(rawName: string, fallback = 'formulir_pdf.pdf'): string {
  const trimmed = rawName.trim();
  if (!trimmed) return fallback;
  const cleaned = trimmed.replace(/[/\\?%*:|"<>]/g, '_');
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

export function hexToRgbNormalized(hex: string) {
  const cleanHex = hex.replace('#', '').trim();
  let r = 0;
  let g = 0;
  let b = 0;
  if (cleanHex.length === 3) {
    r = parseInt(cleanHex[0] + cleanHex[0], 16) || 0;
    g = parseInt(cleanHex[1] + cleanHex[1], 16) || 0;
    b = parseInt(cleanHex[2] + cleanHex[2], 16) || 0;
  } else if (cleanHex.length === 6) {
    r = parseInt(cleanHex.slice(0, 2), 16) || 0;
    g = parseInt(cleanHex.slice(2, 4), 16) || 0;
    b = parseInt(cleanHex.slice(4, 6), 16) || 0;
  }
  return rgb(r / 255, g / 255, b / 255);
}

export function sanitizeTextForWinAnsi(rawText: string, font: PDFFont): string {
  const mapped = rawText
    .replace(/\r\n/g, '\n')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/[\u2713\u2714]/g, 'v')
    .replace(/[\u2717\u2718]/g, 'x')
    .replace(/\u2022/g, '*');

  let result = '';
  for (const ch of mapped) {
    if (ch === '\n' || ch === '\t') {
      result += ch === '\t' ? '  ' : '\n';
      continue;
    }
    try {
      font.encodeText(ch);
      result += ch;
    } catch {
      result += '?';
    }
  }
  return result;
}

export function visualRectToPdfRect(
  box: { x: number; y: number; width: number; height: number },
  rot: number,
  x: number,
  y: number,
  w: number,
  h: number
): { x: number; y: number; width: number; height: number } {
  const vW = rot === 90 || rot === 270 ? box.height : box.width;
  const vH = rot === 90 || rot === 270 ? box.width : box.height;
  const vx = x * vW;
  const vy = (1 - (y + h)) * vH;
  const vw = w * vW;
  const vh = h * vH;

  if (rot === 0) {
    return { x: box.x + vx, y: box.y + vy, width: vw, height: vh };
  }
  if (rot === 90) {
    return {
      x: box.x + (box.width - vy - vh),
      y: box.y + vx,
      width: vh,
      height: vw,
    };
  }
  if (rot === 180) {
    return {
      x: box.x + (box.width - vx - vw),
      y: box.y + (box.height - vy - vh),
      width: vw,
      height: vh,
    };
  }
  return {
    x: box.x + vy,
    y: box.y + (box.height - vx - vw),
    width: vh,
    height: vw,
  };
}

export function pdfRectToVisualNormalized(
  box: { x: number; y: number; width: number; height: number },
  rot: number,
  rect: { x: number; y: number; width: number; height: number }
): { x: number; y: number; width: number; height: number } {
  const vW = rot === 90 || rot === 270 ? box.height : box.width;
  const vH = rot === 90 || rot === 270 ? box.width : box.height;
  const rx = rect.x - box.x;
  const ry = rect.y - box.y;
  const rw = rect.width;
  const rh = rect.height;

  let vx = rx;
  let vy = ry;
  let vw = rw;
  let vh = rh;

  if (rot === 90) {
    vx = ry;
    vy = box.width - rx - rw;
    vw = rh;
    vh = rw;
  } else if (rot === 180) {
    vx = box.width - rx - rw;
    vy = box.height - ry - rh;
  } else if (rot === 270) {
    vx = box.height - ry - rh;
    vy = rx;
    vw = rh;
    vh = rw;
  }

  return {
    x: Math.max(0, Math.min(0.98, vx / Math.max(vW, 1))),
    y: Math.max(0, Math.min(0.98, 1 - (vy + vh) / Math.max(vH, 1))),
    width: Math.max(0.015, Math.min(1, vw / Math.max(vW, 1))),
    height: Math.max(0.015, Math.min(1, vh / Math.max(vH, 1))),
  };
}

/**
 * Membuat dokumen PDF A4 kosong baru untuk merancang formulir dari nol.
 */
export async function createBlankFormPdfFile(fileName = 'formulir_baru.pdf'): Promise<File> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.addPage([595.28, 841.89]); // A4 Portrait
  const bytes = await pdfDoc.save();
  const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' });
  return new File([blob], fileName, { type: 'application/pdf' });
}

export async function inspectPdfForForms(
  file: File,
  onProgress?: (loaded: number, total: number) => void
): Promise<InspectPdfFormsResult> {
  const pdfjs = await getPdfjs();
  const fileBuffer = await file.arrayBuffer();

  // 1. Render halaman visual menggunakan PDF.js (kloning buffer aman)
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(fileBuffer.slice(0)),
    cMapUrl: `${window.location.origin}/cmaps/`,
    cMapPacked: true,
  });

  const pdf = await loadingTask.promise;
  const totalPages = pdf.numPages;
  const pages: FormPdfPageItem[] = [];

  for (let i = 1; i <= totalPages; i++) {
    const page = await pdf.getPage(i);
    const initialViewport = page.getViewport({ scale: 1 });
    const targetPreviewWidth = 1050;
    const previewScale = Math.min(2.3, targetPreviewWidth / Math.max(initialViewport.width, 1));
    const previewViewport = page.getViewport({ scale: previewScale });

    const previewCanvas = document.createElement('canvas');
    const previewCtx = previewCanvas.getContext('2d');
    previewCanvas.width = Math.floor(previewViewport.width);
    previewCanvas.height = Math.floor(previewViewport.height);

    if (previewCtx) {
      previewCtx.fillStyle = '#FFFFFF';
      previewCtx.fillRect(0, 0, previewCanvas.width, previewCanvas.height);
      await page.render({
        canvas: previewCanvas,
        canvasContext: previewCtx,
        viewport: previewViewport,
      }).promise;
    }

    const previewUrl = previewCanvas.toDataURL('image/jpeg', 0.9);

    const thumbCanvas = document.createElement('canvas');
    const thumbCtx = thumbCanvas.getContext('2d');
    const thumbW = 180;
    const thumbH = Math.max(
      1,
      Math.round((thumbW * previewCanvas.height) / Math.max(previewCanvas.width, 1))
    );
    thumbCanvas.width = thumbW;
    thumbCanvas.height = thumbH;
    if (thumbCtx) {
      thumbCtx.drawImage(previewCanvas, 0, 0, thumbW, thumbH);
    }
    const thumbnailUrl = thumbCanvas.toDataURL('image/jpeg', 0.78);

    pages.push({
      pageNum: i,
      width: Math.round(initialViewport.width * 100) / 100,
      height: Math.round(initialViewport.height * 100) / 100,
      aspectRatio: initialViewport.width / Math.max(initialViewport.height, 1),
      previewUrl,
      thumbnailUrl,
    });

    onProgress?.(i, totalPages);
  }

  // 2. Ekstrak kolom AcroForm yang sudah ada menggunakan pdf-lib
  const fields: FormFieldItem[] = [];
  const existingFieldNames: string[] = [];

  try {
    const pdfDoc = await PDFDocument.load(fileBuffer.slice(0), {
      ignoreEncryption: true,
    });
    const pdfPages = pdfDoc.getPages();
    const form = pdfDoc.getForm();
    const rawFields = form.getFields();

    // Peta fallback widget ref -> pageIndex dari Annots halaman
    const annotPageMap = new Map<string, number>();
    pdfPages.forEach((pg, idx) => {
      try {
        const annots = pg.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
        if (annots) {
          for (let a = 0; a < annots.size(); a++) {
            const ref = annots.get(a);
            if (ref instanceof PDFRef) {
              annotPageMap.set(ref.toString(), idx);
            }
          }
        }
      } catch {
        // Lewati jika struktur Annots tidak standar
      }
    });

    const resolveWidgetPageIndex = (widget: { P: () => PDFRef | undefined; dict: unknown }): number => {
      const pRef = widget.P();
      if (pRef) {
        const idx = pdfPages.findIndex((p) => p.ref === pRef);
        if (idx >= 0) return idx;
      }
      try {
        const wRef = pdfDoc.context.getObjectRef(widget.dict as never);
        if (wRef && annotPageMap.has(wRef.toString())) {
          return annotPageMap.get(wRef.toString())!;
        }
      } catch {
        // fallback ke halaman pertama
      }
      return 0;
    };

    for (const rawField of rawFields) {
      const fieldName = rawField.getName();
      existingFieldNames.push(fieldName);
      const widgets = rawField.acroField.getWidgets();
      const isReadOnly = rawField.isReadOnly();

      if (rawField instanceof PDFTextField) {
        const isMultiline = rawField.isMultiline();
        const textVal = rawField.getText() || '';

        widgets.forEach((widget, wIdx) => {
          const pageIdx = resolveWidgetPageIndex(widget);

          const pg = pdfPages[pageIdx];
          const rot = (pg.getRotation().angle % 360 + 360) % 360;
          const box = pg.getCropBox() || pg.getMediaBox() || {
            x: 0,
            y: 0,
            width: pg.getWidth(),
            height: pg.getHeight(),
          };
          const norm = pdfRectToVisualNormalized(box, rot, widget.getRectangle());

          fields.push({
            id: `existing_${fieldName}_${wIdx}`,
            name: fieldName,
            type: isMultiline ? 'textarea' : 'text',
            pageNum: pageIdx + 1,
            x: norm.x,
            y: norm.y,
            width: norm.width,
            height: norm.height,
            value: textVal,
            checked: false,
            options: [],
            optionValue: '',
            fontSize: isMultiline ? 11 : Math.max(9, Math.min(18, Math.round((norm.height * (rot === 90 || rot === 270 ? box.width : box.height)) * 0.55))),
            borderColorHex: '#64748B',
            backgroundColorHex: '#F8FAFC',
            textColorHex: '#0F172A',
            readOnly: isReadOnly,
            isExisting: true,
            originalFieldName: fieldName,
            originalWidgetIndex: wIdx,
          });
        });
      } else if (rawField instanceof PDFCheckBox) {
        const isChecked = rawField.isChecked();
        widgets.forEach((widget, wIdx) => {
          const pageIdx = resolveWidgetPageIndex(widget);
          const pg = pdfPages[pageIdx];
          const rot = (pg.getRotation().angle % 360 + 360) % 360;
          const box = pg.getCropBox() || pg.getMediaBox() || {
            x: 0,
            y: 0,
            width: pg.getWidth(),
            height: pg.getHeight(),
          };
          const norm = pdfRectToVisualNormalized(box, rot, widget.getRectangle());

          fields.push({
            id: `existing_${fieldName}_${wIdx}`,
            name: fieldName,
            type: 'checkbox',
            pageNum: pageIdx + 1,
            x: norm.x,
            y: norm.y,
            width: norm.width,
            height: norm.height,
            value: '',
            checked: isChecked,
            options: [],
            optionValue: '',
            fontSize: 12,
            borderColorHex: '#64748B',
            backgroundColorHex: '#FFFFFF',
            textColorHex: '#7E22CE',
            readOnly: isReadOnly,
            isExisting: true,
            originalFieldName: fieldName,
            originalWidgetIndex: wIdx,
          });
        });
      } else if (rawField instanceof PDFDropdown || rawField instanceof PDFOptionList) {
        const opts = rawField.getOptions();
        const selectedArr = rawField.getSelected();
        const selectedVal = selectedArr[0] || opts[0] || '';

        widgets.forEach((widget, wIdx) => {
          const pageIdx = resolveWidgetPageIndex(widget);
          const pg = pdfPages[pageIdx];
          const rot = (pg.getRotation().angle % 360 + 360) % 360;
          const box = pg.getCropBox() || pg.getMediaBox() || {
            x: 0,
            y: 0,
            width: pg.getWidth(),
            height: pg.getHeight(),
          };
          const norm = pdfRectToVisualNormalized(box, rot, widget.getRectangle());

          fields.push({
            id: `existing_${fieldName}_${wIdx}`,
            name: fieldName,
            type: 'dropdown',
            pageNum: pageIdx + 1,
            x: norm.x,
            y: norm.y,
            width: norm.width,
            height: norm.height,
            value: selectedVal,
            checked: false,
            options: opts,
            optionValue: '',
            fontSize: 11,
            borderColorHex: '#64748B',
            backgroundColorHex: '#F8FAFC',
            textColorHex: '#0F172A',
            readOnly: isReadOnly,
            isExisting: true,
            originalFieldName: fieldName,
            originalWidgetIndex: wIdx,
          });
        });
      } else if (rawField instanceof PDFRadioGroup) {
        const opts = rawField.getOptions();
        const selectedOption = rawField.getSelected() || '';

        widgets.forEach((widget, wIdx) => {
          const pageIdx = resolveWidgetPageIndex(widget);
          const pg = pdfPages[pageIdx];
          const rot = (pg.getRotation().angle % 360 + 360) % 360;
          const box = pg.getCropBox() || pg.getMediaBox() || {
            x: 0,
            y: 0,
            width: pg.getWidth(),
            height: pg.getHeight(),
          };
          const norm = pdfRectToVisualNormalized(box, rot, widget.getRectangle());

          const onVal = widget.getOnValue()?.decodeText();
          const optIdx = onVal !== undefined && !isNaN(Number(onVal)) ? Number(onVal) : wIdx;
          const resolvedOpt = opts[optIdx] || onVal || `Opsi_${wIdx + 1}`;

          fields.push({
            id: `existing_${fieldName}_${wIdx}`,
            name: fieldName,
            type: 'radio',
            pageNum: pageIdx + 1,
            x: norm.x,
            y: norm.y,
            width: norm.width,
            height: norm.height,
            value: selectedOption,
            checked: selectedOption === resolvedOpt,
            options: opts,
            optionValue: resolvedOpt,
            fontSize: 11,
            borderColorHex: '#64748B',
            backgroundColorHex: '#FFFFFF',
            textColorHex: '#7E22CE',
            readOnly: isReadOnly,
            isExisting: true,
            originalFieldName: fieldName,
            originalWidgetIndex: wIdx,
          });
        });
      }
    }
  } catch (formErr) {
    console.warn('Inspeksi AcroForm notice:', formErr);
  }

  return {
    file,
    fileName: file.name,
    fileSize: file.size,
    totalPages,
    pages,
    fields,
    existingFieldNames,
  };
}

export async function executePdfForms(
  file: File,
  fields: FormFieldItem[],
  existingFieldNames: string[],
  flatten: boolean,
  onProgress?: (current: number, total: number) => void
): Promise<SavePdfFormsResult> {
  const fileBuffer = await file.arrayBuffer();
  const pdfDoc = await PDFDocument.load(fileBuffer.slice(0), {
    ignoreEncryption: true,
  });

  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const form = pdfDoc.getForm();
  const pdfPages = pdfDoc.getPages();
  const totalPages = pdfPages.length;

  // 1. Hapus field bawaan yang dihapus pengguna
  const keptOrigNames = new Set(
    fields.filter((f) => f.isExisting && f.originalFieldName).map((f) => f.originalFieldName!)
  );
  for (const origName of existingFieldNames) {
    if (!keptOrigNames.has(origName)) {
      try {
        const fToRemove = form.getFieldMaybe(origName);
        if (fToRemove) {
          form.removeField(fToRemove);
        }
      } catch {
        // Abaikan jika sudah terhapus
      }
    }
  }

  const totalFields = fields.length;
  let processed = 0;

  // Kumpulkan radio group baru maupun existing agar tidak bentrok nama
  const usedNames = new Set<string>(
    form.getFields().map((f) => f.getName())
  );

  const ensureUniqueName = (raw: string): string => {
    const base = raw.trim().replace(/[^\w.-]/g, '_') || 'kolom';
    if (!usedNames.has(base)) {
      usedNames.add(base);
      return base;
    }
    let counter = 2;
    while (usedNames.has(`${base}_${counter}`)) {
      counter++;
    }
    const unique = `${base}_${counter}`;
    usedNames.add(unique);
    return unique;
  };

  // 2. Terapkan nilai & posisi untuk existing fields
  const existingFields = fields.filter((f) => f.isExisting && f.originalFieldName);
  const existingByOrigName = new Map<string, FormFieldItem[]>();
  for (const ef of existingFields) {
    const list = existingByOrigName.get(ef.originalFieldName!) || [];
    list.push(ef);
    existingByOrigName.set(ef.originalFieldName!, list);
  }

  for (const [origName, items] of existingByOrigName.entries()) {
    try {
      const pdfField = form.getFieldMaybe(origName);
      if (!pdfField) continue;

      const widgets = pdfField.acroField.getWidgets();
      for (const item of items) {
        const wIdx = item.originalWidgetIndex ?? 0;
        const widget = widgets[wIdx];
        if (widget && item.pageNum >= 1 && item.pageNum <= totalPages) {
          const pg = pdfPages[item.pageNum - 1];
          const rot = (pg.getRotation().angle % 360 + 360) % 360;
          const box = pg.getCropBox() || pg.getMediaBox() || {
            x: 0,
            y: 0,
            width: pg.getWidth(),
            height: pg.getHeight(),
          };
          const rect = visualRectToPdfRect(box, rot, item.x, item.y, item.width, item.height);
          widget.setRectangle(rect);
        }
      }

      const firstItem = items[0];
      if (pdfField instanceof PDFTextField) {
        const safeText = sanitizeTextForWinAnsi(firstItem.value || '', font);
        pdfField.setText(safeText);
        try {
          pdfField.updateAppearances(font);
        } catch {
          // Lewati bila /DA kustom tidak cocok
        }
      } else if (pdfField instanceof PDFCheckBox) {
        if (firstItem.checked) pdfField.check();
        else pdfField.uncheck();
      } else if (pdfField instanceof PDFDropdown || pdfField instanceof PDFOptionList) {
        if (firstItem.value && pdfField.getOptions().includes(firstItem.value)) {
          pdfField.select(firstItem.value);
        }
      } else if (pdfField instanceof PDFRadioGroup) {
        if (firstItem.value && pdfField.getOptions().includes(firstItem.value)) {
          pdfField.select(firstItem.value);
        }
      }
    } catch (err) {
      console.warn(`Gagal memperbarui field bawaan ${origName}:`, err);
    }

    processed += items.length;
    onProgress?.(processed, totalFields);
  }

  // 3. Buat kolom formulir BARU (Non-Radio dulu)
  const newNonRadio = fields.filter((f) => !f.isExisting && f.type !== 'radio');
  for (const item of newNonRadio) {
    if (item.pageNum < 1 || item.pageNum > totalPages) continue;
    const pg = pdfPages[item.pageNum - 1];
    const rot = (pg.getRotation().angle % 360 + 360) % 360;
    const box = pg.getCropBox() || pg.getMediaBox() || {
      x: 0,
      y: 0,
      width: pg.getWidth(),
      height: pg.getHeight(),
    };
    const rect = visualRectToPdfRect(box, rot, item.x, item.y, item.width, item.height);
    const fieldName = ensureUniqueName(item.name);

    const borderColor = hexToRgbNormalized(item.borderColorHex || '#94A3B8');
    const backgroundColor = hexToRgbNormalized(item.backgroundColorHex || '#F8FAFC');
    const textColor = hexToRgbNormalized(item.textColorHex || '#0F172A');

    if (item.type === 'text' || item.type === 'textarea') {
      const tf = form.createTextField(fieldName);
      if (item.type === 'textarea') {
        tf.enableMultiline();
      }
      tf.setText(sanitizeTextForWinAnsi(item.value || '', font));
      tf.addToPage(pg, {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        font,
        textColor,
        borderColor,
        backgroundColor,
        borderWidth: 1,
      });
      tf.setFontSize(Math.max(7, Math.min(28, item.fontSize || 11)));
    } else if (item.type === 'checkbox') {
      const cb = form.createCheckBox(fieldName);
      cb.addToPage(pg, {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        textColor,
        borderColor,
        backgroundColor,
        borderWidth: 1.2,
      });
      if (item.checked) {
        cb.check();
      }
    } else if (item.type === 'dropdown') {
      const dd = form.createDropdown(fieldName);
      const validOpts = item.options
        .map((o) => sanitizeTextForWinAnsi(o.trim(), font))
        .filter((o) => o.length > 0);
      const finalOpts = validOpts.length > 0 ? validOpts : ['Pilihan 1', 'Pilihan 2'];
      dd.addOptions(finalOpts);
      dd.addToPage(pg, {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        font,
        textColor,
        borderColor,
        backgroundColor,
        borderWidth: 1,
      });
      dd.setFontSize(Math.max(7, Math.min(22, item.fontSize || 11)));
      const safeVal = sanitizeTextForWinAnsi(item.value || '', font);
      if (safeVal && finalOpts.includes(safeVal)) {
        dd.select(safeVal);
      } else if (finalOpts.length > 0) {
        dd.select(finalOpts[0]);
      }
    }

    processed += 1;
    onProgress?.(processed, totalFields);
  }

  // 4. Buat group RADIO baru (dikelompokkan berdasarkan item.name)
  const newRadios = fields.filter((f) => !f.isExisting && f.type === 'radio');
  const radiosByGroup = new Map<string, FormFieldItem[]>();
  for (const r of newRadios) {
    const key = r.name.trim() || 'grup_radio';
    const list = radiosByGroup.get(key) || [];
    list.push(r);
    radiosByGroup.set(key, list);
  }

  for (const [groupName, groupItems] of radiosByGroup.entries()) {
    const uniqueGroupName = ensureUniqueName(groupName);
    const rg = form.createRadioGroup(uniqueGroupName);
    const usedOptValues = new Set<string>();
    let selectedOptToApply: string | null = null;

    for (let idx = 0; idx < groupItems.length; idx++) {
      const item = groupItems[idx];
      if (item.pageNum < 1 || item.pageNum > totalPages) continue;
      const pg = pdfPages[item.pageNum - 1];
      const rot = (pg.getRotation().angle % 360 + 360) % 360;
      const box = pg.getCropBox() || pg.getMediaBox() || {
        x: 0,
        y: 0,
        width: pg.getWidth(),
        height: pg.getHeight(),
      };
      const rect = visualRectToPdfRect(box, rot, item.x, item.y, item.width, item.height);

      let optVal = sanitizeTextForWinAnsi(item.optionValue || `Opsi_${idx + 1}`, font);
      if (usedOptValues.has(optVal)) {
        optVal = `${optVal}_${idx + 1}`;
      }
      usedOptValues.add(optVal);

      rg.addOptionToPage(optVal, pg, {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        borderColor: hexToRgbNormalized(item.borderColorHex || '#64748B'),
        backgroundColor: hexToRgbNormalized(item.backgroundColorHex || '#FFFFFF'),
        textColor: hexToRgbNormalized(item.textColorHex || '#7E22CE'),
        borderWidth: 1.2,
      });

      if (item.value === item.optionValue || item.checked) {
        selectedOptToApply = optVal;
      }
    }

    if (selectedOptToApply) {
      try {
        rg.select(selectedOptToApply);
      } catch {
        // Abaikan jika opsi tidak cocok
      }
    }

    processed += groupItems.length;
    onProgress?.(processed, totalFields);
  }

  // 5. Jika mode Kunci / Flatten aktif, ratakan semua kolom menjadi teks/grafik permanen
  if (flatten) {
    try {
      form.updateFieldAppearances(font);
    } catch {
      // Abaikan warning minor pada font custom PDF sumber
    }
    form.flatten();
  }

  const modifiedBytes = await pdfDoc.save();
  const blob = new Blob([modifiedBytes as unknown as BlobPart], { type: 'application/pdf' });
  const rawBaseName = stripPdfExtension(file.name);
  const suffix = flatten ? '_formulir_final.pdf' : '_formulir.pdf';
  const outputFileName = sanitizePdfFilename(`${rawBaseName}${suffix}`);

  return {
    blob,
    fileName: outputFileName,
    fileSize: blob.size,
    totalPages,
    totalFieldsCount: fields.length,
    flattened: flatten,
  };
}
