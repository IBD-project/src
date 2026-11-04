export interface User {
  id: string;
  username: string;
  email: string;
  first_name: string;
  last_name: string;
  is_active: boolean;
  created_at: string;
}

export interface UsersPageMetadata {
  current_page: number;
  page_size: number;
  total_items: number;
  total_pages: number;
}

export interface UsersPageResponse {
  items: User[];
  metadata: UsersPageMetadata;
}

export interface CreateUserPayload {
  email: string;
  first_name: string;
  last_name: string;
  password: string;
  username: string;
}

