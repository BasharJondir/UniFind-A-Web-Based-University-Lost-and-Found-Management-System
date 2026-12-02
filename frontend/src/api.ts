import {
  Item,
  ItemInput,
  ItemStatus,
  Stats,
  FilterState,
  User,
  UserRole,
  AdminStats,
  AuthResponse,
  LoginInput,
  SignupInput,
} from "./types";

// In-memory token storage (persists per tab session)
let inMemoryAccessToken: string | null = null;
let onAuthFailureCallback: (() => void) | null = null;

export function setAccessToken(token: string | null) {
  inMemoryAccessToken = token;
  if (token) {
    sessionStorage.setItem("unifind_access_token", token);
  } else {
    sessionStorage.removeItem("unifind_access_token");
  }
}

export function getAccessToken(): string | null {
  if (!inMemoryAccessToken) {
    inMemoryAccessToken = sessionStorage.getItem("unifind_access_token");
  }
  return inMemoryAccessToken;
}

export function setOnAuthFailure(callback: () => void) {
  onAuthFailureCallback = callback;
}

async function request<T>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  url: string,
  body?: any,
  isRetry: boolean = false
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };

  const token = getAccessToken();
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const options: RequestInit = {
    method,
    headers,
    credentials: "same-origin", // send HttpOnly cookies for refresh endpoint
  };

  if (body !== undefined) {
    options.body = JSON.stringify(body);
  }

  const res = await fetch(url, options);

  // If access token expired (401) and not already a retry, attempt automatic silent refresh
  if (res.status === 401 && !isRetry && !url.includes("/api/auth/")) {
    try {
      const refreshRes = await fetch("/api/auth/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
      });

      if (refreshRes.ok) {
        const refreshData = await refreshRes.json();
        if (refreshData.access_token) {
          setAccessToken(refreshData.access_token);
          // Retry the original request with the fresh token
          return request<T>(method, url, body, true);
        }
      }
    } catch {
      // Network error while refreshing; fall through to clear auth
    }

    // Refresh failed or returned 401/403; clear client session immediately
    setAccessToken(null);
    if (onAuthFailureCallback) onAuthFailureCallback();
  }

  let data: any = null;
  const contentType = res.headers.get("content-type");
  if (contentType && contentType.includes("application/json")) {
    data = await res.json();
  } else {
    data = await res.text();
  }

  if (!res.ok) {
    const errorDetail =
      typeof data === "object" && data?.detail ? data.detail : res.statusText;
    throw new Error(errorDetail || `Request failed with status ${res.status}`);
  }

  return data as T;
}

// ==========================================
// Authentication API Endpoints
// ==========================================

export async function signupApi(data: SignupInput): Promise<User> {
  return request<User>("POST", "/api/auth/signup", data);
}

export async function loginApi(credentials: LoginInput): Promise<AuthResponse> {
  const res = await request<AuthResponse>("POST", "/api/auth/login", credentials);
  if (res.access_token) {
    setAccessToken(res.access_token);
  }
  return res;
}

export async function refreshApi(): Promise<{ access_token: string }> {
  const res = await request<{ access_token: string }>("POST", "/api/auth/refresh");
  if (res.access_token) {
    setAccessToken(res.access_token);
  }
  return res;
}

export async function logoutApi(): Promise<{ message: string }> {
  const token = getAccessToken();
  // Clear client token immediately so no subsequent request uses it while logout is in-flight
  setAccessToken(null);

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const res = await fetch("/api/auth/logout", {
    method: "POST",
    headers,
    credentials: "same-origin",
    keepalive: true,
  });

  if (!res.ok) {
    return { message: "Logged out locally." };
  }
  return res.json();
}

export async function fetchMeApi(): Promise<User> {
  return request<User>("GET", "/api/users/me");
}

// ==========================================
// Items & Dashboard Stats API Endpoints
// ==========================================

export async function fetchStats(): Promise<Stats> {
  return request<Stats>("GET", "/api/stats");
}

export async function fetchItems(filters?: Partial<FilterState>): Promise<Item[]> {
  const params = new URLSearchParams();
  if (filters?.search) params.append("search", filters.search);
  if (filters?.type && filters.type !== "all") params.append("type", filters.type);
  if (filters?.category && filters.category !== "all") params.append("category", filters.category);
  if (filters?.status && filters.status !== "all") params.append("status", filters.status);

  const query = params.toString() ? `?${params.toString()}` : "";
  return request<Item[]>("GET", `/api/items${query}`);
}

export async function fetchItem(id: string): Promise<Item> {
  return request<Item>("GET", `/api/items/${id}`);
}

export async function createItem(data: ItemInput): Promise<Item> {
  return request<Item>("POST", "/api/items", data);
}

export async function updateItem(id: string, data: Partial<ItemInput>): Promise<Item> {
  return request<Item>("PUT", `/api/items/${id}`, data);
}

export async function updateItemStatus(id: string, status: ItemStatus): Promise<Item> {
  return request<Item>("PATCH", `/api/items/${id}/status`, { status });
}

export async function deleteItem(id: string): Promise<{ message: string; id: string }> {
  return request<{ message: string; id: string }>("DELETE", `/api/items/${id}`);
}

// ==========================================
// Admin & Moderation API Endpoints
// ==========================================

export async function fetchAdminStats(): Promise<AdminStats> {
  return request<AdminStats>("GET", "/api/admin/stats");
}

export async function fetchAdminUsers(filters?: {
  search?: string;
  role?: string;
  is_banned?: boolean;
}): Promise<User[]> {
  const params = new URLSearchParams();
  if (filters?.search) params.append("search", filters.search);
  if (filters?.role && filters.role !== "all") params.append("role", filters.role);
  if (filters?.is_banned !== undefined) params.append("is_banned", String(filters.is_banned));

  const query = params.toString() ? `?${params.toString()}` : "";
  return request<User[]>("GET", `/api/admin/users${query}`);
}

export async function banUserApi(
  userId: string,
  isBanned: boolean,
  reason?: string
): Promise<User> {
  return request<User>("PATCH", `/api/admin/users/${userId}/ban`, {
    is_banned: isBanned,
    reason: reason || undefined,
  });
}

export async function changeUserRoleApi(
  userId: string,
  role: UserRole
): Promise<User> {
  return request<User>("PATCH", `/api/admin/users/${userId}/role`, { role });
}
