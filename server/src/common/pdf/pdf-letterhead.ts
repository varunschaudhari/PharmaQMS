import type { PDFOptions } from 'puppeteer';

// Shared branding for the 3 genuine multi-section audit/history reports (equipment history,
// calibration-due-by-agency, employee training record) — spread into the `options` passed to
// PdfRenderService.render(). Deliberately NOT applied to every PDF this service renders: the QR
// label templates are 62mm×29mm physical stickers (or an A4 sheet tiled with them) with no room
// for a letterhead, and DOC-4's controlled-copy cover sheet already has its own bespoke header
// band for that specific print/verify workflow — adding a second, competing header there would
// clash rather than help.
//
// IMPORTANT: Chromium's print engine always honors a CSS `@page { margin }` rule when the
// rendered HTML declares one, regardless of Puppeteer's own JS-level `margin` PDFOption or
// `preferCSSPageSize` — a JS `margin` here would be silently ignored by all 3 report templates,
// which each set `@page { margin: 0 }`. The actual header/footer spacing is reserved by each of
// those 3 templates' own `@page` rule (`margin: 18mm 0 12mm 0`, matching the header/footer sizes
// below) — see equipment-history-report-html.ts/calibration-due-by-agency-html.ts/
// employee-record-html.ts. This constant only supplies the header/footer content itself.
const BRAND_NAVY = '#325985';
const BRAND_NAVY_MUTED = '#64748b';

const headerTemplate = `
  <div style="width:100%; font-family:Arial, sans-serif; font-size:9px; color:${BRAND_NAVY};
              padding:0 12mm; display:flex; align-items:baseline;
              justify-content:space-between; border-bottom:1px solid ${BRAND_NAVY}; padding-bottom:3px;">
    <span style="font-weight:bold; letter-spacing:0.3px;">PharmaQMS</span>
    <span style="font-size:7px; color:${BRAND_NAVY_MUTED};">21 CFR Part 11 — Controlled Record</span>
  </div>
`;

const footerTemplate = `
  <div style="width:100%; font-family:Arial, sans-serif; font-size:7px; color:${BRAND_NAVY_MUTED};
              padding:0 12mm; display:flex; justify-content:space-between;
              border-top:0.5px solid #cbd5e1; padding-top:3px;">
    <span>Generated <span class="date"></span></span>
    <span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span>
  </div>
`;

export const REPORT_LETTERHEAD_PDF_OPTIONS: Partial<PDFOptions> = {
  displayHeaderFooter: true,
  headerTemplate,
  footerTemplate,
};
