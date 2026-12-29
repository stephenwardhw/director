export type UserRole = 'user' | 'admin';
export type InterfaceMode = 'basic' | 'advanced';

export interface User {
  id: number;
  email: string;
  name: string;
  role: UserRole;
  interfaceMode: InterfaceMode;
  collapsedListIds?: number[];
  emailVerified: boolean;
  emailVerifiedAt: string | null;
  createdAt: string;
}

export interface BootstrapInfo {
  version: string;
  needsSetup: boolean;
  requiresSetupKey: boolean;
  smtpConfigured: boolean;
  emailVerificationRequired: boolean;
  adminVpnEnforced: boolean;
  adminVpnAllowed: boolean;
  storageDriver: 'mysql' | 'memory';
  mysqlConfigured: boolean;
}

export interface Platform {
  id: number;
  name: string;
  type: 'streaming' | 'physical' | 'digital';
  baseUrl: string;
  createdAt: string;
}

export interface UserGroup {
  id: number;
  name: string;
  ownerId: number;
  ownerName: string;
  memberIds: number[];
  members: Array<{ id: number; name: string; email: string }>;
  createdAt: string;
}

export type ShareScope = 'private' | 'all' | 'custom';

export interface ListShare {
  id: number;
  listId: number;
  targetType: 'user' | 'group';
  targetId: number;
  targetName: string;
}

export interface MovieList {
  id: number;
  name: string;
  description: string;
  ownerId: number;
  ownerName: string;
  shareScope: ShareScope;
  shares: ListShare[];
  isSharedWithMe: boolean;
  sharedReason: string;
  movieCount: number;
  watchedCount: number;
  createdAt: string;
}

export interface MovieReview {
  id: number;
  movieId: number;
  userId: number;
  userName: string;
  rating: number;
  comment: string;
  createdAt: string;
  updatedAt: string;
}

export interface Movie {
  id: number;
  listId: number;
  listName: string;
  listIds: number[];
  listNames: string[];
  addedBy: number;
  addedByName: string;
  title: string;
  year: number | null;
  director: string;
  genre: string;
  runtimeMinutes: number | null;
  synopsis: string;
  posterUrl: string;
  imdbId: string;
  imdbUrl: string;
  platformId: number | null;
  platformName: string;
  platformType: 'streaming' | 'physical' | 'digital';
  platformUrl: string;
  physicalLocation: string;
  barcode: string;
  watched: boolean;
  watchedAt: string | null;
  avgRating: number | null;
  reviewCount: number;
  userReview: MovieReview | null;
  createdAt: string;
  shareToken?: string;
  isSuggestedOnly?: boolean;
  suggestedRecId?: number | null;
}

export interface Recommendation {
  id: number;
  fromUserId: number;
  fromUserName: string;
  toUserId: number;
  toUserName: string;
  movieId?: number | null;
  title: string;
  year: number | null;
  posterUrl: string;
  imdbId: string;
  imdbUrl: string;
  platformId: number | null;
  platformName: string;
  platformUrl: string;
  message: string;
  status: 'pending' | 'added' | 'dismissed';
  createdAt: string;
}

export interface ImdbMatch {
  imdbId: string;
  title: string;
  year: number | null;
  stars: string;
  posterUrl: string;
  imdbUrl: string;
  type: string;
}

export interface RecommendationEmailTemplate {
  subject: string;
  body: string;
}

export type SocialPlatformId =
  | 'whatsapp'
  | 'messenger'
  | 'telegram'
  | 'sms'
  | 'facebook'
  | 'x'
  | 'bluesky'
  | 'threads'
  | 'reddit';

export interface SocialPlatformConfig {
  id: SocialPlatformId;
  label: string;
  enabled: boolean;
  template: string;
}

export interface SocialShareSettings {
  platforms: SocialPlatformConfig[];
}

export interface AdminOverview {
  version: string;
  storageDriver: 'mysql' | 'memory';
  mysqlConfigured: boolean;
  smtpConfigured: boolean;
  emailVerificationRequired: boolean;
  adminVpnEnforced: boolean;
  clientIp: string;
  allowedCidrs: string[];
  userCount: number;
  platformCount: number;
  users: User[];
  platforms: Platform[];
  recommendationEmailTemplate: RecommendationEmailTemplate;
  defaultRecommendationEmailTemplate: RecommendationEmailTemplate;
  socialShareSettings: SocialShareSettings;
  defaultSocialShareSettings: SocialShareSettings;
}

export interface SharedViewer {
  id: number;
  name: string;
  email: string;
  watched: boolean;
  watchedAt: string | null;
}



