// Re-export from shared config
export { COMPANY, getSlackMessageUrl } from "../../../config/company";

// Helper to build Google Slides URLs (not company-specific)
export function getSlidesUrl(presentationId: string, slideIndex: number): string {
  return `https://docs.google.com/presentation/d/${presentationId}/edit#slide=id.p${slideIndex + 1}`;
}
