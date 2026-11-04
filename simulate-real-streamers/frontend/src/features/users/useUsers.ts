import { useState, useEffect, useCallback } from 'react';
import { User, UsersPageMetadata, CreateUserPayload } from './types';
import { usersApi } from './api';
import { useModals } from '../../context/ModalContext';

export function useUsers() {
  const [users, setUsers] = useState<User[]>([]);
  const [metadata, setMetadata] = useState<UsersPageMetadata>({
    current_page: 1,
    page_size: 50,
    total_items: 0,
    total_pages: 1,
  });
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { showError, showMessage } = useModals();

  const fetchUsers = useCallback(
    async (page = 1, pageSize = 50) => {
      setIsLoading(true);
      try {
        const response = await usersApi.listUsers(page, pageSize);
        setUsers(response.items || []);
        if (response.metadata) {
          setMetadata(response.metadata);
        }
      } catch (err) {
        showError(err, 'Users Directory Error');
      } finally {
        setIsLoading(false);
      }
    },
    [showError]
  );

  const createUser = async (payload: CreateUserPayload): Promise<User | null> => {
    setIsSubmitting(true);
    try {
      const newUser = await usersApi.createUser(payload);
      showMessage(
        `User ${newUser.first_name} ${newUser.last_name} (@${newUser.username}) was created successfully.`,
        'User Created',
        'success'
      );
      await fetchUsers(metadata.current_page, metadata.page_size);
      return newUser;
    } catch (err) {
      showError(err, 'Create User Failed');
      return null;
    } finally {
      setIsSubmitting(false);
    }
  };

  useEffect(() => {
    fetchUsers(1, 50);
  }, [fetchUsers]);

  return {
    users,
    metadata,
    isLoading,
    isSubmitting,
    fetchUsers,
    createUser,
  };
}

