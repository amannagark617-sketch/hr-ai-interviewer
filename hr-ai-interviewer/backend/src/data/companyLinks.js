// The company's public links, in ONE place. Used by the Job Description's icon strip (see
// documentTemplates.js, applyCompanyLinks) so nothing about where an icon points is baked into a
// .docx - change a URL here (or set the matching env var on Cloud Run) and every JD generated
// afterwards uses it.
//
// An icon whose URL is blank is simply left off the document, never rendered as a dead link:
// a candidate-facing JD pointing at the wrong Instagram is worse than one with no Instagram icon.
//
// website / linkedin / youtube / ambitionbox come from files HR supplied (the original JD PDF's
// own link annotations, and letterheadOverlay.js's AmbitionBox page). instagram / facebook / x
// were NOT in anything supplied and could not be verified, so they ship blank - fill them in.
export const COMPANY_LINKS = {
  website: process.env.COMPANY_WEBSITE_URL || "https://www.littlenap.in/",
  // The numeric company id from HR's own JD PDF; LinkedIn redirects it to the public page.
  linkedin: process.env.COMPANY_LINKEDIN_URL || "https://www.linkedin.com/company/6585499/",
  youtube: process.env.COMPANY_YOUTUBE_URL || "https://www.youtube.com/watch?v=-H8TVK_nOsY",
  ambitionbox:
    process.env.COMPANY_AMBITIONBOX_URL || "https://www.ambitionbox.com/overview/little-nap-recliners-overview",
  instagram: process.env.COMPANY_INSTAGRAM_URL || "",
  facebook: process.env.COMPANY_FACEBOOK_URL || "",
  x: process.env.COMPANY_X_URL || "",
};

// Marker host the .docx's hyperlink relationships are written against; applyCompanyLinks swaps
// "https://links.littlenap.invalid/<key>" for COMPANY_LINKS[key] at render time.
export const LINK_PLACEHOLDER_PREFIX = "https://links.littlenap.invalid/";
