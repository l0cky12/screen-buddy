/** Prompt files are imported as text (Vite and Vitest ). */
declare module "*.md?raw" {
  const text: string;
  export default text;
}
