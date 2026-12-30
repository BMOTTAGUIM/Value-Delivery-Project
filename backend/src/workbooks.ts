import ExcelJS from 'exceljs';
import type { FastifyReply } from 'fastify';
import { HttpError } from './hub.js';

const maxExpanded = 160 * 1024 * 1024;

export async function readWorkbook(bytes: Buffer) {
  // Bound the ZIP before passing user-supplied data to the workbook reader.
  let footer = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65_557); offset--) {
    if (bytes.readUInt32LE(offset) === 0x06054b50 && offset + 22 + bytes.readUInt16LE(offset + 20) === bytes.length) {
      footer = offset;
      break;
    }
  }
  if (footer < 0) throw new HttpError(400, 'O arquivo precisa ser um XLSX válido.');
  const files = bytes.readUInt16LE(footer + 10);
  const end = bytes.readUInt32LE(footer + 12) + bytes.readUInt32LE(footer + 16);
  let offset = bytes.readUInt32LE(footer + 16);
  let total = 0;
  if (files > 1000 || end > footer || bytes.readUInt32LE(footer + 4) !== 0) {
    throw new HttpError(400, 'Estrutura de planilha não suportada.');
  }
  for (let file = 0; file < files; file++) {
    if (offset + 46 > end || bytes.readUInt32LE(offset) !== 0x02014b50) throw new HttpError(400, 'XLSX inválido.');
    const length = bytes.readUInt16LE(offset + 28);
    total += bytes.readUInt32LE(offset + 24);
    const name = bytes.toString('utf8', offset + 46, offset + 46 + length);
    if (total > maxExpanded || /(?:vbaProject\.bin|^xl\/externalLinks\/)/i.test(name)) {
      throw new HttpError(400, 'O XLSX está acima do tamanho permitido ou contém vínculos externos ou macros.');
    }
    offset += 46 + length + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
    if (offset > end) throw new HttpError(400, 'XLSX inválido.');
  }
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(new Uint8Array(bytes).buffer);
  } catch {
    throw new HttpError(400, 'Não foi possível interpretar a planilha XLSX.');
  }
  return book;
}

export function sheet(book: ExcelJS.Workbook, name: string, headings: readonly string[], widths: number[] = []) {
  const result = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  result.addRow(headings);
  result.columns.forEach((col, index) => { col.width = widths[index] ?? 21; });
  result.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headings.length } };
  const head = result.getRow(1);
  head.height = 27;
  head.eachCell(cell => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF12334A' } };
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { vertical: 'middle' };
  });
  return result;
}

export async function sendWorkbook(reply: FastifyReply, filename: string, book: ExcelJS.Workbook) {
  const buffer = await book.xlsx.writeBuffer();
  return reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    .header('Content-Disposition', `attachment; filename="${filename}"`).send(Buffer.from(buffer));
}
