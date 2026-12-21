import { CsvError, parse } from 'csv-parse/sync';

export function csvRecords(text: string): string[][] | null {
  try {
    return parse(text, { bom: true, skip_empty_lines: true });
  } catch (error) {
    if (error instanceof CsvError) return null;
    throw error;
  }
}
