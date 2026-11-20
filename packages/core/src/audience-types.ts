/** Browser-safe audience identity. Distribution eligibility remains a separate concern. */
export const audienceProfiles = [
  'executive',
  'technical-leader',
  'tenant-owner',
  'technical-operations',
  'general'
] as const;
export type AudienceProfile = (typeof audienceProfiles)[number];
export const audienceLabels: Record<AudienceProfile, string> = {
  executive: 'C-suite and executive decision-makers',
  'technical-leader': 'Technical leaders',
  'tenant-owner': 'Tenant owners',
  'technical-operations': 'Technical leaders and tenant owners',
  general: 'General audience'
};
export interface ProjectAudienceSettings {
  schemaVersion: '1.0.0';
  profile: AudienceProfile;
  label: string;
  context: 'ebc' | 'general';
}
