export type SocketStatus = 'Connecting' | 'Live' | 'Disconnected' | 'Reconnecting';
import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

export type ThemeMode = 'dark' | 'light' | 'system';

const THEME_STORAGE_KEY = 'apiwatch_theme';
const SIDEBAR_STORAGE_KEY = 'apiwatch_sidebar_collapsed';

function readInitialTheme(): ThemeMode {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'dark' || raw === 'light' || raw === 'system') {
      return raw;
    }
  } catch {
    // Ignore storage access errors.
  }
  return 'dark';
}

function readInitialSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export interface UiState {
  themeMode: ThemeMode;
  sidebarCollapsed: boolean;
  mobileNavOpen: boolean;
  searchOpen: boolean;
  socketStatus: SocketStatus;
  previewMode: boolean;
}

const initialState: UiState = {
  themeMode: readInitialTheme(),
  sidebarCollapsed: readInitialSidebarCollapsed(),
  mobileNavOpen: false,
  searchOpen: false,
  socketStatus: 'Disconnected',
  previewMode: false,
};

const uiSlice = createSlice({
  name: 'ui',
  initialState,
  reducers: {
    setSocketStatus(state, action: PayloadAction<SocketStatus>) {
      state.socketStatus = action.payload;
    },
    setThemeMode(state, action: PayloadAction<ThemeMode>) {
      state.themeMode = action.payload;
      try {
        localStorage.setItem(THEME_STORAGE_KEY, action.payload);
      } catch {
        // Non-sensitive preference persistence failure is safe to ignore.
      }
    },
    toggleSidebarCollapsed(state) {
      state.sidebarCollapsed = !state.sidebarCollapsed;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, String(state.sidebarCollapsed));
      } catch {
        // Ignore storage errors.
      }
    },
    setSidebarCollapsed(state, action: PayloadAction<boolean>) {
      state.sidebarCollapsed = action.payload;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, String(action.payload));
      } catch {
        // Ignore storage errors.
      }
    },
    setMobileNavOpen(state, action: PayloadAction<boolean>) {
      state.mobileNavOpen = action.payload;
    },
    setSearchOpen(state, action: PayloadAction<boolean>) {
      state.searchOpen = action.payload;
    },
    setPreviewMode(state, action: PayloadAction<boolean>) {
      state.previewMode = action.payload;
    },
  },
});

export const {
  setSocketStatus,
  setThemeMode,
  toggleSidebarCollapsed,
  setSidebarCollapsed,
  setMobileNavOpen,
  setSearchOpen,
  setPreviewMode,
} = uiSlice.actions;

export default uiSlice.reducer;
