export interface TokenSet {
  access_token: string;
  refresh_token?: string;
  expires_at?: number; // epoch ms
  cloud_id?: string; // Atlassian cloud ID
  site_url?: string; // Direct Jira site URL (e.g., https://your-site.atlassian.net)
}

export interface JiraIssue {
  id: string;
  key: string;
  fields: any;
}
