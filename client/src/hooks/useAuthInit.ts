import { useEffect, useRef } from 'react';
import { refreshAccessTokenOnce } from '../services/axiosClient';
import { clearAuthSession } from '../store/authSlice';
import { useAppDispatch, useAppSelector } from '../store/hooks';

/**
 * Rehydrates the in-memory JWT access token from the HttpOnly refresh cookie once
 * when the application mounts.
 */
export function useAuthInit(): boolean {
  const dispatch = useAppDispatch();
  const isInitialized = useAppSelector((state) => state.auth.isInitialized);
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current || isInitialized) {
      return;
    }
    startedRef.current = true;

    void (async () => {
      const token = await refreshAccessTokenOnce();
      if (!token) {
        // Initial unauthenticated visit should not display a "session expired" warning.
        dispatch(clearAuthSession({ expired: false }));
      }
    })();
  }, [dispatch, isInitialized]);

  return isInitialized;
}
