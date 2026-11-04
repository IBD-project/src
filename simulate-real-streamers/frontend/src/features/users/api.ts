import { request } from '../../services/httpClient';
import { normalizePage, normalizePageSize } from '../../services/pagination';
import { CreateUserPayload, User, UsersPageResponse } from './types';

export const usersApi = {
  async listUsers(page = 1, pageSize = 50): Promise<UsersPageResponse> {
    const validPageSize = normalizePageSize(pageSize, 50);
    return request<UsersPageResponse>('/api/relay', '/api/users', {
      method: 'GET',
      params: {
        page: normalizePage(page),
        page_size: validPageSize,
      },
      errorContextTitle: 'Failed to fetch users',
    });
  },

  async getUserById(id: string): Promise<User> {
    return request<User>('/api/relay', `/api/user/${encodeURIComponent(id)}`, {
      method: 'GET',
      errorContextTitle: 'Failed to fetch user profile',
    });
  },

  async createUser(payload: CreateUserPayload): Promise<User> {
    return request<User>('/api/relay', '/api/users', {
      method: 'POST',
      body: JSON.stringify(payload),
      errorContextTitle: 'Failed to create user',
    });
  },
};

