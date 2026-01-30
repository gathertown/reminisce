// Company-specific configuration for Reminisce
// Modify these values when adapting for another company

export const COMPANY = {
  // Company name and description for AI context
  name: "Gather",
  description: "a virtual office/video chat startup founded in 2020",
  
  // Slack workspace subdomain (e.g., "gather-town" for gather-town.slack.com)
  slackWorkspace: "gather-town",
  
  // Context for image descriptions (what kinds of images are typical)
  imageContext: `
- Screenshots of Gather spaces (2D overhead view, pixel-art avatars)
- Product UI screenshots
- Team photos and celebration moments
- Memes and reaction images
- Architecture diagrams and technical drawings
`,

  // Context for chapter titles
  titleContext: "a retrospective book about Gather, a virtual office startup",
  
  // Example caption for image selection prompt
  exampleCaption: "An early mockup of the avatar customization screen that would become one of Gather's most beloved features.",

  // App branding
  appTitle: "Reminisce",
};

// Helper to build Slack message URLs
export function getSlackMessageUrl(channelId: string, ts: string, threadTs?: string): string {
  const tsWithoutDot = ts.replace(".", "");
  let url = `https://${COMPANY.slackWorkspace}.slack.com/archives/${channelId}/p${tsWithoutDot}`;
  if (threadTs) {
    url += `?thread_ts=${threadTs}&cid=${channelId}`;
  }
  return url;
}


