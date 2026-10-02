import { isImageName } from "./tg-download";

/**
 * Что панели нужно знать о чеке, чтобы выбрать превью, плашку PDF или ссылку.
 *
 * Тип из бота («photo» / «document» / «pdf») говорит лишь о том, как файл был
 * отправлен: скриншот, посланный «как файл», приходил как document, и панель
 * показывала ссылку вместо картинки. Поэтому у скачанных файлов смотрим на
 * расширение, а на тип из бота опираемся только для старых чеков.
 */
export function toProofInfo<
  T extends { proofFile: string | null; proofType: string | null; proofFileId: string | null }
>(reg: T) {
  return {
    ...reg,
    hasProof: !!(reg.proofFile || reg.proofFileId),
    proofIsImage: reg.proofFile ? isImageName(reg.proofFile) : reg.proofType === "photo",
    proofIsPdf: reg.proofType === "pdf" || (reg.proofFile ?? "").toLowerCase().endsWith(".pdf"),
  };
}
