import type { RedactionReportAccumulator } from "./report.js";
import type {
  RedactionReport,
  RedactionResult,
  RedactionWarning,
  SafeRedactionError,
} from "./types.js";

type AdapterReportState = {
  reportAccumulator: RedactionReportAccumulator;
  warnings: readonly RedactionWarning[];
};

export function success<T>(
  value: T,
  state: AdapterReportState,
): RedactionResult<T> {
  const report = snapshotAdapterReport(state);
  return { ok: true, value, report, warnings: report.warnings };
}

export function createFailure(
  state: AdapterReportState,
  code: SafeRedactionError["code"],
  message: string,
): Extract<RedactionResult<never>, { ok: false }> {
  state.reportAccumulator.markFailed();
  const report = snapshotAdapterReport(state);
  return {
    ok: false,
    report,
    warnings: report.warnings,
    error: { code, message },
  };
}

export function failureFromResult<T>(
  result: Extract<RedactionResult<T>, { ok: false }>,
  state: AdapterReportState,
): Extract<RedactionResult<never>, { ok: false }> {
  state.reportAccumulator.add(result.report);
  const report = snapshotAdapterReport(state);
  return {
    ok: false,
    report,
    warnings: report.warnings,
    error: result.error,
  };
}

function snapshotAdapterReport(state: AdapterReportState): RedactionReport {
  const report = state.reportAccumulator.snapshot();
  return { ...report, warnings: [...report.warnings, ...state.warnings] };
}
