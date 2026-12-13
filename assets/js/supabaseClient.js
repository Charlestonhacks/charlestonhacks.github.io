// ======================================================================
// CharlestonHacks Innovation Engine — SUPABASE CLIENT
// Fully aligned with:
//   ✓ community table (user_id PK, unique email)
//   ✓ RLS: auth.uid() = user_id
//   ✓ Profile System FINAL
//   ✓ Storage: hacksbucket
//   ✓ FIXED: Never overwrites existing user data!
// ======================================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// ======================================================================
// 1. CREATE SUPABASE CLIENT (Singleton pattern to prevent multiple instances)
// ======================================================================
// Keep the server's cooldown even when the SDK discards response headers.
// No URL, credentials or response data leave this module.
let retryAt = 0;
export function bbsRetryAt() { return retryAt; }

function siteFetch(url, options) {
  if (!location.pathname.endsWith("/bbs.html")) return fetch(url, options);
  const endpoint = new URL(url, location.href).pathname;
  const init = { ...options, cache: "no-store" };
  if (endpoint.endsWith("/auth/v1/user")) {
    const timeout = AbortSignal.timeout(4500);
    init.signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  }
  const pending = fetch(url, init);
  return Promise.resolve(pending).then(response => {
    if (response.status === 429 || response.status === 503) {
      const value = response.headers.get("Retry-After")?.trim();
      const until = /^\d+$/.test(value) ? Date.now() + Number(value) * 1000 : Date.parse(value);
      retryAt = Math.max(retryAt, Number.isFinite(until) ? until : Date.now() + 4000);
    }
    return response;
  });
}

let supabaseInstance;

if (window.supabase) {
  // Reuse existing client if module is imported multiple times
  supabaseInstance = window.supabase;
  console.log("♻️ Reusing existing Supabase client");
} else {
  // Create new client only if one doesn't exist
  try {
    supabaseInstance = createClient(
      "https://mqbsjlgnsirqsmfnreqd.supabase.co",
      "sb_publishable_hKGoZiLtCe6BxgQjG23h2Q_hbGC-At3",
      {
        auth: {
          autoRefreshToken: true,
          persistSession: true,
          detectSessionInUrl: false, // Disable - auth.js handles URL parsing to avoid lock
          storage: window.localStorage, // Explicit localStorage usage
          storageKey: 'supabase.auth.token', // Consistent storage key
          flowType: 'pkce', // Use PKCE flow for better security
          debug: false, // Disable debug to reduce noise
        },
        realtime: {
          params: {
            eventsPerSecond: 10 // Limit events to prevent overwhelming the connection
          },
          timeout: 10000, // 10 second timeout for connection attempts
          heartbeatIntervalMs: 30000, // Send heartbeat every 30 seconds
          reconnectAfterMs: (tries) => {
            // Exponential backoff: 1s, 2s, 4s, 8s, max 30s
            return Math.min(1000 * Math.pow(2, tries), 30000);
          }
        },
        global: {
          // Protected BBS responses must never come from the HTTP cache.
          fetch: siteFetch,
          headers: {
            'X-Client-Info': 'charlestonhacks-dashboard'
          }
        }
      }
    );
    window.supabase = supabaseInstance;
    console.log("✅ Supabase client initialized");
    console.log("ℹ️ WebSocket errors are expected and handled gracefully - system uses polling fallback");
    
    // ✅ SUPABASE OPTIMIZATION: Initialize bootstrap session and realtime manager
    if (window.bootstrapSession) {
      window.bootstrapSession.initialize(supabaseInstance);
      console.log("✅ Bootstrap session initialized");
    }
    if (window.realtimeManager) {
      window.realtimeManager.initialize(supabaseInstance);
      console.log("✅ Realtime manager initialized");
    }
  } catch (error) {
    console.error("❌ Failed to initialize Supabase client:", error);
    throw error;
  }
}

export const supabase = supabaseInstance;
export const supabaseClient = supabaseInstance;
// ======================================================================
// 2. OAUTH PROVIDERS
// ======================================================================
export async function signInWithGitHub() {
  return await supabase.auth.signInWithOAuth({
    provider: "github",
    options: {
      // Return to the page that started sign-in (the old dashboard is retired)
      redirectTo: window.location.origin + window.location.pathname,
    },
  });
}

export async function signInWithGoogle() {
  return await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      // Return to the page that started sign-in (the old dashboard is retired)
      redirectTo: window.location.origin + window.location.pathname,
    },
  });
}

// ======================================================================
// 3. ENSURE COMMUNITY USER EXISTS (MIGRATED TO USE BOOTSTRAP SESSION)
// ======================================================================
export async function ensureCommunityUser() {
  // ✅ SUPABASE OPTIMIZATION: Use bootstrap session if available
  if (window.bootstrapSession?.isInitialized) {
    console.log('✅ Using bootstrapSession.getCommunityUser()');
    const communityUser = await window.bootstrapSession.getCommunityUser();
    if (communityUser) {
      console.log(`✅ Community user loaded via bootstrap: ${communityUser.email}`);
      return communityUser;
    }
    // If bootstrap returns null, fall through to legacy logic
  }

  // LEGACY FALLBACK (will be removed after full migration)
  console.warn('⚠️ Using legacy ensureCommunityUser (should migrate to bootstrap)');
  
  // Use the global user set by auth.js to avoid calling getSession()
  const user = window.currentAuthUser;

  if (!user) {
    console.warn("⚠️ No logged-in user for community sync");
    return;
  }

  // --- STEP 1: CHECK IF PROFILE ALREADY EXISTS (by user_id) ---
  const { data: existingProfile, error: fetchError } = await supabase
    .from("community")
    .select("id, email, user_id")
    .eq("user_id", user.id)
    .maybeSingle();

  if (fetchError) {
    console.error("❌ Error checking for existing profile:", fetchError);
    return;
  }

  // --- STEP 2: IF PROFILE EXISTS, DO NOTHING (PRESERVE USER DATA!) ---
  if (existingProfile) {
    console.log(
      `✅ Profile already exists for: ${existingProfile.email} (id: ${existingProfile.id})`
    );
    return;
  }

  // --- STEP 2.5: CHECK FOR MIGRATED PROFILE (by email) ---
  // This handles users from the old app who are logging in for the first time
  const { data: migratedProfile, error: migratedError } = await supabase
    .from("community")
    .select("id, email, user_id, name")
    .eq("email", user.email)
    .is("user_id", null) // Only match profiles without user_id (migrated users)
    .maybeSingle();

  if (!migratedError && migratedProfile) {
    // Found a migrated profile! Link it to this auth user
    console.log(
      `🔗 Found migrated profile for ${user.email}! Linking to auth user...`
    );
    
    const { error: updateError } = await supabase
      .from("community")
      .update({ user_id: user.id })
      .eq("id", migratedProfile.id);

    if (updateError) {
      console.error("❌ Failed to link migrated profile:", updateError);
      return;
    }

    console.log(
      `✅ Successfully reclaimed profile: ${migratedProfile.name} (${migratedProfile.email})`
    );
    return;
  }

  // --- STEP 3: ONLY INSERT IF NEW USER ---
  console.log(`🆕 Creating new profile for: ${user.email}`);
  
  const payload = {
    user_id: user.id,
    email: user.email,
    name: user.email?.split("@")[0] || "New User",
    skills: "",
    interests: [],
    availability: "Available",
    bio: "",
    image_url: null,
    profile_completed: false,
  };

  const { data, error } = await supabase
    .from("community")
    .insert(payload)
    .select()
    .single();

  if (error) {
    console.error("❌ Failed to create community profile:", error);
    return;
  }

  console.log(
    `✅ New profile created for: ${data.email} → id: ${data.id}`
  );
}

// ======================================================================
// 4. AUTH STATE LISTENER
// ======================================================================
// NOTE: Auth state changes are handled by auth.js to avoid duplicate
// listeners and lock contention. The ensureCommunityUser() function
// is called from profile.js after successful authentication.

// ======================================================================
// 5. UTILITY FUNCTIONS
// ======================================================================

/**
 * Check if user is authenticated
 */
export async function isAuthenticated() {
  return !!window.currentAuthUser;
}

/**
 * Get current user
 */
export async function getCurrentUser() {
  return window.currentAuthUser || null;
}

/**
 * Get user profile from community table
 */
export async function getUserProfile() {
  const user = window.currentAuthUser;
  if (!user) return null;

  const { data, error } = await supabase
    .from("community")
    .select("*")
    .eq("user_id", user.id)
    .single();

  if (error) {
    console.error("Error fetching user profile:", error);
    return null;
  }

  return data;
}

// ======================================================================
// 6. EXPORT ALL FUNCTIONS
// ======================================================================
export default {
  supabase,
  signInWithGitHub,
  signInWithGoogle,
  ensureCommunityUser,
  isAuthenticated,
  getCurrentUser,
  getUserProfile,
};
