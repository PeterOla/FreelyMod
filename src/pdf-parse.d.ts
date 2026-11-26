declare module 'pdf-parse-debugging-disabled' {
  const pdfParse: (data: Buffer) => Promise<{ text: string }>;
  export default pdfParse;
}
