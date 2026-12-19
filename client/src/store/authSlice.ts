import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { PublicUser, WorkspaceSummary } from '../types/auth';

export interface AuthState {
  user: PublicUser | null;
  /** Stored strictly in memory (never persisted to localStorage or sessionStorage). */
  accessToken: string | null;
  workspaces: WorkspaceSummary[];
  activeWorkspaceId: string | null;
  isAuthenticated: boolean;
  isInitialized: boolean;
  sessionExpired: boolean;
}

const initialState: AuthState = {
  user: null,
  accessToken: null,
  workspaces: [],
  activeWorkspaceId: null,
  isAuthenticated: false,
  isInitialized: false,
  sessionExpired: false,
};

function resolveActiveWorkspaceId(
  currentId: string | null,
  workspaces: WorkspaceSummary[],
): string | null {
  if (workspaces.length === 0) {
    return null;
  }
  if (currentId && workspaces.some((ws) => ws.id === currentId)) {
    return currentId;
  }
  return workspaces[0].id;
}

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    setAuthSession(
      state,
      action: PayloadAction<{
        user: PublicUser;
        accessToken: string;
        workspaces: WorkspaceSummary[];
      }>,
    ) {
      state.user = action.payload.user;
      state.accessToken = action.payload.accessToken;
      state.workspaces = action.payload.workspaces;
      state.activeWorkspaceId = resolveActiveWorkspaceId(
        state.activeWorkspaceId,
        action.payload.workspaces,
      );
      state.isAuthenticated = true;
      state.isInitialized = true;
      state.sessionExpired = false;
    },
    setWorkspaces(state, action: PayloadAction<WorkspaceSummary[]>) {
      state.workspaces = action.payload;
      state.activeWorkspaceId = resolveActiveWorkspaceId(state.activeWorkspaceId, action.payload);
    },
    addWorkspace(state, action: PayloadAction<WorkspaceSummary>) {
      state.workspaces.push(action.payload);
      state.activeWorkspaceId = action.payload.id;
    },
    setActiveWorkspace(state, action: PayloadAction<string>) {
      if (state.workspaces.some((ws) => ws.id === action.payload)) {
        state.activeWorkspaceId = action.payload;
      }
    },
    clearAuthSession(state, action: PayloadAction<{ expired?: boolean } | undefined>) {
      state.user = null;
      state.accessToken = null;
      state.workspaces = [];
      state.activeWorkspaceId = null;
      state.isAuthenticated = false;
      state.isInitialized = true;
      state.sessionExpired = action.payload?.expired ?? false;
    },
    setInitialized(state, action: PayloadAction<boolean>) {
      state.isInitialized = action.payload;
    },
    dismissSessionExpired(state) {
      state.sessionExpired = false;
    },
  },
});

export const {
  setAuthSession,
  setWorkspaces,
  addWorkspace,
  setActiveWorkspace,
  clearAuthSession,
  setInitialized,
  dismissSessionExpired,
} = authSlice.actions;

export default authSlice.reducer;
