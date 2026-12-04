import PDFDocument from "pdfkit";
import type { MetricDelta } from "@/lib/analytics/calculations";
import {
  DEFAULT_REPORT_SECTIONS,
  type ReportSectionsConfig,
  type ReportSnapshotData,
} from "@/lib/reports/types";

const MARGIN = 42;
const FOOTER_BOTTOM_RESERVE = 54;

const COLORS = {
  primary: "#4338ca",
  ink: "#0f172a",
  muted: "#475569",
  subtle: "#64748b",
  border: "#cbd5e1",
  bgLight: "#f8fafc",
  bgIndigo: "#eef2ff",
  bgAmber: "#fffbeb",
  bgEmerald: "#ecfdf5",
  rose: "#be123c",
  orange: "#c2410c",
  amber: "#b45309",
  sky: "#0369a1",
  emerald: "#047857",
};

function fmtInt(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

function fmtPct(ratio: number, decimals = 2): string {
  return `${(ratio * 100).toFixed(decimals)}%`;
}

function fmtPos(pos: number): string {
  return pos > 0 ? pos.toFixed(1) : "-";
}

function fmtDelta(delta: MetricDelta, invertGood = false): string {
  if (delta.percentChange === null) return "New vs prior";
  if (delta.absoluteChange === 0) return "0.0%";
  const sign = delta.percentChange > 0 ? "+" : "";
  const dirLabel =
    delta.percentChange === 0
      ? ""
      : invertGood
        ? delta.absoluteChange < 0
          ? " (improved)"
          : " (worse)"
        : "";
  return `${sign}${delta.percentChange.toFixed(1)}%${dirLabel}`;
}

function severityColor(sev: string): string {
  switch (sev) {
    case "CRITICAL":
      return COLORS.rose;
    case "HIGH":
      return COLORS.orange;
    case "MEDIUM":
      return COLORS.amber;
    case "LOW":
      return COLORS.sky;
    default:
      return COLORS.emerald;
  }
}

function ensureSpace(doc: PDFKit.PDFDocument, neededHeight: number): void {
  const usableBottom = doc.page.height - FOOTER_BOTTOM_RESERVE;
  if (doc.y + neededHeight > usableBottom) {
    doc.addPage();
    doc.y = MARGIN;
  }
}

function drawSectionHeading(doc: PDFKit.PDFDocument, title: string): void {
  ensureSpace(doc, 40);
  doc.moveDown(0.4);
  doc
    .font("Helvetica-Bold")
    .fontSize(13)
    .fillColor(COLORS.ink)
    .text(title, MARGIN, doc.y, {
      width: doc.page.width - MARGIN * 2,
    });
  const lineY = doc.y + 3;
  doc
    .moveTo(MARGIN, lineY)
    .lineTo(doc.page.width - MARGIN, lineY)
    .lineWidth(1)
    .strokeColor(COLORS.primary)
    .stroke();
  doc.y = lineY + 8;
}

function drawKpiBoxes(
  doc: PDFKit.PDFDocument,
  cards: Array<{ label: string; value: string; subtext: string }>
): void {
  const gap = 8;
  const contentWidth = doc.page.width - MARGIN * 2;
  const boxWidth = (contentWidth - gap * (cards.length - 1)) / cards.length;
  const boxHeight = 56;

  ensureSpace(doc, boxHeight + 10);
  const startY = doc.y;

  cards.forEach((card, idx) => {
    const x = MARGIN + idx * (boxWidth + gap);
    doc
      .roundedRect(x, startY, boxWidth, boxHeight, 4)
      .fillAndStroke(COLORS.bgLight, COLORS.border);

    doc
      .font("Helvetica")
      .fontSize(8)
      .fillColor(COLORS.subtle)
      .text(card.label, x + 8, startY + 8, {
        width: boxWidth - 16,
        lineBreak: false,
        ellipsis: true,
      });

    doc
      .font("Helvetica-Bold")
      .fontSize(14)
      .fillColor(COLORS.ink)
      .text(card.value, x + 8, startY + 20, {
        width: boxWidth - 16,
        lineBreak: false,
        ellipsis: true,
      });

    doc
      .font("Helvetica")
      .fontSize(7.5)
      .fillColor(COLORS.muted)
      .text(card.subtext, x + 8, startY + 39, {
        width: boxWidth - 16,
        lineBreak: false,
        ellipsis: true,
      });
  });

  doc.y = startY + boxHeight + 10;
}

interface TableColumn {
  header: string;
  widthRatio: number;
  align?: "left" | "right";
}

function drawTable(
  doc: PDFKit.PDFDocument,
  columns: TableColumn[],
  rows: string[][],
  emptyText: string
): void {
  const contentWidth = doc.page.width - MARGIN * 2;
  if (rows.length === 0) {
    ensureSpace(doc, 26);
    doc
      .font("Helvetica-Oblique")
      .fontSize(9)
      .fillColor(COLORS.subtle)
      .text(emptyText, MARGIN, doc.y, { width: contentWidth });
    doc.moveDown(0.6);
    return;
  }

  const colWidths = columns.map((c) => Math.floor(contentWidth * c.widthRatio));

  const renderHeader = () => {
    ensureSpace(doc, 24);
    const headerY = doc.y;
    const headerH = 20;
    doc
      .rect(MARGIN, headerY, contentWidth, headerH)
      .fillAndStroke(COLORS.ink, COLORS.ink);

    let x = MARGIN;
    columns.forEach((col, i) => {
      const w = colWidths[i] ?? 60;
      doc
        .font("Helvetica-Bold")
        .fontSize(8)
        .fillColor("#ffffff")
        .text(col.header, x + 4, headerY + 6, {
          width: w - 8,
          align: col.align ?? "left",
          lineBreak: false,
          ellipsis: true,
        });
      x += w;
    });

    doc.y = headerY + headerH;
  };

  renderHeader();

  rows.forEach((row, rowIdx) => {
    doc.font("Helvetica").fontSize(8);
    let maxTextHeight = 12;
    row.forEach((cell, i) => {
      const w = Math.max(20, (colWidths[i] ?? 60) - 8);
      const h = doc.heightOfString(cell, { width: w });
      if (h > maxTextHeight) maxTextHeight = h;
    });

    const rowHeight = Math.min(80, Math.max(18, Math.ceil(maxTextHeight) + 8));
    const usableBottom = doc.page.height - FOOTER_BOTTOM_RESERVE;
    if (doc.y + rowHeight > usableBottom) {
      doc.addPage();
      doc.y = MARGIN;
      renderHeader();
    }

    const rowY = doc.y;
    const fill = rowIdx % 2 === 1 ? COLORS.bgLight : "#ffffff";
    doc
      .rect(MARGIN, rowY, contentWidth, rowHeight)
      .fillAndStroke(fill, "#e2e8f0");

    let x = MARGIN;
    row.forEach((cell, i) => {
      const w = colWidths[i] ?? 60;
      const col = columns[i];
      doc
        .font("Helvetica")
        .fontSize(8)
        .fillColor(COLORS.ink)
        .text(cell, x + 4, rowY + 4, {
          width: w - 8,
          height: rowHeight - 6,
          align: col?.align ?? "left",
          ellipsis: true,
        });
      x += w;
    });

    doc.y = rowY + rowHeight;
  });

  doc.moveDown(0.7);
}

function drawLabeledBlock(
  doc: PDFKit.PDFDocument,
  label: string,
  body: string,
  bgColor: string,
  borderColor: string
): void {
  const contentWidth = doc.page.width - MARGIN * 2;
  doc.font("Helvetica").fontSize(8.5);
  const bodyH = doc.heightOfString(body, { width: contentWidth - 16 });
  const totalH = Math.ceil(bodyH) + 24;

  ensureSpace(doc, Math.min(totalH, 240));
  const y = doc.y;
  doc
    .roundedRect(MARGIN, y, contentWidth, totalH, 4)
    .fillAndStroke(bgColor, borderColor);

  doc
    .font("Helvetica-Bold")
    .fontSize(8)
    .fillColor(COLORS.ink)
    .text(label, MARGIN + 8, y + 6, { width: contentWidth - 16 });

  doc
    .font("Helvetica")
    .fontSize(8.5)
    .fillColor(COLORS.muted)
    .text(body, MARGIN + 8, y + 18, { width: contentWidth - 16 });

  doc.y = y + totalH + 6;
}

export async function generateSeoReportPdf(params: {
  title: string;
  snapshotData: ReportSnapshotData;
  includedSections?: Partial<ReportSectionsConfig>;
}): Promise<Buffer> {
  const sections: ReportSectionsConfig = {
    ...DEFAULT_REPORT_SECTIONS,
    ...(params.includedSections ?? {}),
  };
  const data = params.snapshotData;

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margin: MARGIN,
      bufferPages: true,
      info: {
        Title: params.title,
        Author: "SearchLens SEO Platform",
      },
    });

    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const contentWidth = doc.page.width - MARGIN * 2;

    // Header Banner
    doc
      .font("Helvetica-Bold")
      .fontSize(18)
      .fillColor(COLORS.ink)
      .text(params.title, MARGIN, MARGIN, { width: contentWidth });

    doc
      .font("Helvetica")
      .fontSize(9.5)
      .fillColor(COLORS.muted)
      .text(
        `${data.metadata.projectName} (${data.metadata.websiteDomain}) • Window: ${data.metadata.dateFrom} to ${data.metadata.dateTo} (${data.metadata.totalDays}d) vs ${data.metadata.compareFrom} to ${data.metadata.compareTo}`,
        MARGIN,
        doc.y + 3,
        { width: contentWidth }
      );

    doc
      .font("Helvetica")
      .fontSize(8)
      .fillColor(COLORS.subtle)
      .text(
        `Generated: ${new Date(data.metadata.generatedAt).toUTCString()}${
          data.metadata.linkedAnalysisRunId
            ? ` • Linked Analysis Run: ${data.metadata.linkedAnalysisRunId} (Thresholds v${data.metadata.thresholdsVersion ?? "1.0.0"})`
            : " • Performance Snapshot"
        }`,
        MARGIN,
        doc.y + 2,
        { width: contentWidth }
      );

    doc.moveDown(0.6);

    // 1. Executive Summary
    if (sections.executiveSummary) {
      drawSectionHeading(doc, "1. Executive Summary");
      const summaryLabel =
        data.executiveSummary.source === "ai_summary"
          ? `AI Executive Synthesis (${data.executiveSummary.model ?? "AI"})`
          : "Deterministic Summary";

      drawLabeledBlock(
        doc,
        summaryLabel,
        data.executiveSummary.summaryText,
        data.executiveSummary.source === "ai_summary"
          ? COLORS.bgIndigo
          : COLORS.bgLight,
        COLORS.border
      );

      if (data.executiveSummary.priorityThemes.length > 0) {
        data.executiveSummary.priorityThemes.forEach((theme) => {
          drawLabeledBlock(
            doc,
            `Priority Theme: ${theme.theme} (${theme.affectedCount} finding(s))`,
            theme.rationale,
            COLORS.bgLight,
            COLORS.border
          );
        });
      }

      if (data.executiveSummary.dataCaveats) {
        drawLabeledBlock(
          doc,
          "Summary Caveats",
          data.executiveSummary.dataCaveats,
          COLORS.bgAmber,
          "#fcd34d"
        );
      }
    }

    // 2. GSC Performance
    if (sections.gscPerformance) {
      drawSectionHeading(doc, "2. Google Search Console Organic Performance");
      if (!data.gscPerformance.connected || !data.gscPerformance.kpis) {
        drawLabeledBlock(
          doc,
          "Search Console Status",
          "No active Google Search Console property metrics were synced in this period.",
          COLORS.bgAmber,
          "#fcd34d"
        );
      } else {
        const g = data.gscPerformance.kpis;
        drawKpiBoxes(doc, [
          {
            label: "Total Organic Clicks",
            value: fmtInt(g.clicks.current),
            subtext: `${fmtDelta(g.clicks)} (prior ${fmtInt(g.clicks.previous)})`,
          },
          {
            label: "Total Impressions",
            value: fmtInt(g.impressions.current),
            subtext: `${fmtDelta(g.impressions)} (prior ${fmtInt(g.impressions.previous)})`,
          },
          {
            label: "Weighted Average CTR",
            value: fmtPct(g.ctr.current, 2),
            subtext: `${fmtDelta(g.ctr)} (prior ${fmtPct(g.ctr.previous, 2)})`,
          },
          {
            label: "Weighted Avg Position",
            value: fmtPos(g.position.current),
            subtext: `${fmtDelta(g.position, true)} (prior ${fmtPos(g.position.previous)})`,
          },
        ]);
      }
    }

    // 3. GA4 Performance
    if (sections.ga4Performance) {
      drawSectionHeading(doc, "3. Google Analytics 4 Organic Search Performance");
      if (!data.ga4Performance.connected || !data.ga4Performance.kpis) {
        drawLabeledBlock(
          doc,
          "GA4 Property Status",
          data.ga4Performance.statusNote ??
            "Google Analytics 4 is not connected for this project.",
          COLORS.bgAmber,
          "#fcd34d"
        );
      } else {
        const a = data.ga4Performance.kpis;
        drawKpiBoxes(doc, [
          {
            label: "Organic Sessions",
            value: fmtInt(a.sessions.current),
            subtext: `${fmtDelta(a.sessions)} (prior ${fmtInt(a.sessions.previous)})`,
          },
          {
            label: "Engaged Sessions",
            value: fmtInt(a.engagedSessions.current),
            subtext: `${fmtDelta(a.engagedSessions)} (prior ${fmtInt(a.engagedSessions.previous)})`,
          },
          {
            label: "Engagement Rate",
            value: fmtPct(a.engagementRate.current, 1),
            subtext: `${fmtDelta(a.engagementRate)} (prior ${fmtPct(a.engagementRate.previous, 1)})`,
          },
          {
            label: "Organic Key Events",
            value: fmtInt(a.keyEvents.current),
            subtext: data.ga4Performance.hasKeyEventsConfigured
              ? `${fmtDelta(a.keyEvents)} (prior ${fmtInt(a.keyEvents.previous)})`
              : "No key events recorded",
          },
        ]);

        if (data.ga4Performance.statusNote) {
          drawLabeledBlock(
            doc,
            "GA4 Disclosure",
            data.ga4Performance.statusNote,
            COLORS.bgAmber,
            "#fcd34d"
          );
        }
      }
    }

    // 4. Top Landing Pages
    if (sections.topPages) {
      drawSectionHeading(doc, "4. Top Organic Landing Pages (Joined GSC + GA4)");
      drawTable(
        doc,
        [
          { header: "Normalized Path", widthRatio: 0.34, align: "left" },
          { header: "Clicks", widthRatio: 0.1, align: "right" },
          { header: "Impr.", widthRatio: 0.12, align: "right" },
          { header: "CTR", widthRatio: 0.09, align: "right" },
          { header: "Pos", widthRatio: 0.08, align: "right" },
          { header: "Sessions", widthRatio: 0.1, align: "right" },
          { header: "Eng %", widthRatio: 0.09, align: "right" },
          { header: "Keys", widthRatio: 0.08, align: "right" },
        ],
        data.topPages.map((p) => [
          p.normalizedPath,
          p.gsc ? fmtInt(p.gsc.clicks.current) : "-",
          p.gsc ? fmtInt(p.gsc.impressions.current) : "-",
          p.gsc ? fmtPct(p.gsc.ctr.current, 1) : "-",
          p.gsc ? fmtPos(p.gsc.position.current) : "-",
          p.ga4 ? fmtInt(p.ga4.sessions.current) : "-",
          p.ga4 ? fmtPct(p.ga4.engagementRate.current, 1) : "-",
          p.ga4 ? fmtInt(p.ga4.keyEvents.current) : "-",
        ]),
        "No landing-page metrics recorded for this date window."
      );
    }

    // 5. Top Search Queries
    if (sections.topQueries) {
      drawSectionHeading(doc, "5. Top Search Queries");
      drawTable(
        doc,
        [
          { header: "Search Query", widthRatio: 0.46, align: "left" },
          { header: "Clicks", widthRatio: 0.12, align: "right" },
          { header: "Click Δ", widthRatio: 0.12, align: "right" },
          { header: "Impressions", widthRatio: 0.12, align: "right" },
          { header: "CTR", widthRatio: 0.09, align: "right" },
          { header: "Pos", widthRatio: 0.09, align: "right" },
        ],
        data.topQueries.map((q) => [
          q.query,
          fmtInt(q.clicks.current),
          fmtDelta(q.clicks),
          fmtInt(q.impressions.current),
          fmtPct(q.ctr.current, 1),
          fmtPos(q.position.current),
        ]),
        "No search query metrics recorded for this date window."
      );
    }

    // 6. Countries & Devices
    if (sections.countriesAndDevices) {
      drawSectionHeading(doc, "6. Country & Device Breakdown");
      drawTable(
        doc,
        [
          { header: "Device", widthRatio: 0.25, align: "left" },
          { header: "GSC Clicks", widthRatio: 0.15, align: "right" },
          { header: "GSC Impr.", widthRatio: 0.18, align: "right" },
          { header: "GSC CTR", widthRatio: 0.12, align: "right" },
          { header: "GA4 Sessions", widthRatio: 0.15, align: "right" },
          { header: "GA4 Eng %", widthRatio: 0.15, align: "right" },
        ],
        data.countriesAndDevices.devices.map((d) => [
          d.device,
          d.gsc ? fmtInt(d.gsc.clicks.current) : "-",
          d.gsc ? fmtInt(d.gsc.impressions.current) : "-",
          d.gsc ? fmtPct(d.gsc.ctr.current, 1) : "-",
          d.ga4 ? fmtInt(d.ga4.sessions.current) : "-",
          d.ga4 ? fmtPct(d.ga4.engagementRate.current, 1) : "-",
        ]),
        "No device breakdown available."
      );

      drawTable(
        doc,
        [
          { header: "Top Countries (GSC)", widthRatio: 0.34, align: "left" },
          { header: "Clicks", widthRatio: 0.16, align: "right" },
          { header: "Impressions", widthRatio: 0.2, align: "right" },
          { header: "CTR", widthRatio: 0.15, align: "right" },
          { header: "Avg Pos", widthRatio: 0.15, align: "right" },
        ],
        data.countriesAndDevices.gscCountries.map((c) => [
          c.country,
          fmtInt(c.clicks.current),
          fmtInt(c.impressions.current),
          fmtPct(c.ctr.current, 1),
          fmtPos(c.position.current),
        ]),
        "No country metrics available."
      );
    }

    // 7. Verified Findings & AI Recommendations
    if (sections.findingsAndRecommendations) {
      drawSectionHeading(
        doc,
        "7. Verified SEO Findings & Prioritised Recommendations"
      );
      if (data.findingsAndRecommendations.length === 0) {
        drawLabeledBlock(
          doc,
          "No Linked Findings",
          data.metadata.linkedAnalysisRunId
            ? "The linked analysis run recorded 0 deterministic findings exceeding significance thresholds."
            : "No deterministic analysis run was linked to this report.",
          COLORS.bgLight,
          COLORS.border
        );
      } else {
        data.findingsAndRecommendations.forEach((f, idx) => {
          ensureSpace(doc, 90);
          doc
            .font("Helvetica-Bold")
            .fontSize(10)
            .fillColor(severityColor(f.severity))
            .text(
              `#${idx + 1} [${f.severity} • ${f.confidence} CONFIDENCE] ${f.title}`,
              MARGIN,
              doc.y,
              { width: contentWidth }
            );

          const entityParts: string[] = [`Rule: ${f.ruleId}`];
          if (f.affectedUrl) entityParts.push(`URL: ${f.affectedUrl}`);
          if (f.affectedQuery) entityParts.push(`Query: "${f.affectedQuery}"`);

          doc
            .font("Helvetica")
            .fontSize(8)
            .fillColor(COLORS.subtle)
            .text(entityParts.join("  •  "), MARGIN, doc.y + 2, {
              width: contentWidth,
            });
          doc.moveDown(0.3);

          drawLabeledBlock(
            doc,
            "Verified Evidence (Measured Fact & Rule Observation)",
            `${f.measuredFact} ${f.calculatedObservation} Next step: ${f.recommendedNextStep}`,
            COLORS.bgLight,
            COLORS.border
          );

          if (f.aiInterpretation) {
            drawLabeledBlock(
              doc,
              `AI Action Plan (Priority ${f.aiInterpretation.implementationPriority})`,
              `${f.aiInterpretation.plainEnglishExplanation} Recommended Action: ${f.aiInterpretation.recommendedAction} | Caveat (Does Not Prove): ${f.aiInterpretation.whatItDoesNotProve} | Verify: ${f.aiInterpretation.verificationMethod}`,
              COLORS.bgIndigo,
              "#a5b4fc"
            );
          }

          doc.moveDown(0.3);
        });
      }
    }

    // 8. Data Limitations & Disclaimers
    if (sections.dataLimitations) {
      drawSectionHeading(doc, "8. Data Limitations & Disclaimers");
      const limitationsText =
        data.dataLimitations.length > 0
          ? data.dataLimitations.map((l) => `• ${l}`).join("\n")
          : "No additional data limitations flagged for this snapshot.";
      drawLabeledBlock(
        doc,
        "Methodology & API Disclosures",
        limitationsText,
        COLORS.bgAmber,
        "#fcd34d"
      );
    }

    // Footer pass with Page X of Y
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const footerY = doc.page.height - 32;
      doc
        .font("Helvetica")
        .fontSize(7.5)
        .fillColor(COLORS.subtle)
        .text(
          `${data.metadata.websiteDomain} • SEO Performance & Diagnostic Snapshot`,
          MARGIN,
          footerY,
          { width: contentWidth * 0.7, lineBreak: false }
        );
      doc
        .font("Helvetica")
        .fontSize(7.5)
        .fillColor(COLORS.subtle)
        .text(`Page ${i + 1} of ${range.count}`, MARGIN, footerY, {
          width: contentWidth,
          align: "right",
          lineBreak: false,
        });
    }

    doc.end();
  });
}
