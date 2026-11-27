import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import flagsmith from 'flagsmith';
import {
  TARGET_FLAG_NAMES,
  type FlagValue,
  type TargetFlagName,
} from '../../shared/types.ts';
import { getSimulatedDefaultsForIdentity } from './utils/behavior.ts';

declare global {
  interface Window {
    __flags?: Record<string, FlagValue>;
    __statewitnessIdentity?: string;
    __statewitnessSource?: 'flagsmith' | 'simulated';
  }
}

export type FlagEvaluationSource = 'flagsmith' | 'simulated';

interface TargetFlagsContextValue {
  identity: string;
  flags: Record<string, FlagValue>;
  source: FlagEvaluationSource;
  loading: boolean;
  error: string | null;
  switchIdentity: (nextIdentity: string) => void;
  setSimulatedFlag: (flagName: TargetFlagName, enabled: boolean) => void;
  getFlagEnabled: (flagName: TargetFlagName) => boolean;
}

const TargetFlagsContext = createContext<TargetFlagsContextValue | null>(null);

function readIdentityFromUrl(): string {
  if (typeof window === 'undefined') return 'free_tier_user';
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('identity')?.trim();
  return raw && raw.length > 0 ? raw : 'free_tier_user';
}

function normalizeFlagsmithFlags(): Record<string, FlagValue> {
  const all = flagsmith.getAllFlags();
  const normalized: Record<string, FlagValue> = {};

  for (const name of TARGET_FLAG_NAMES) {
    const entry = all[name];
    normalized[name] = {
      enabled: Boolean(entry?.enabled ?? flagsmith.hasFeature(name)),
      value:
        entry?.value === undefined || entry?.value === null
          ? null
          : String(entry.value),
    };
  }

  // Also mirror any extra flags returned by Flagsmith onto window.__flags
  for (const [key, entry] of Object.entries(all)) {
    if (!(key in normalized)) {
      normalized[key] = {
        enabled: Boolean(entry.enabled),
        value:
          entry.value === undefined || entry.value === null
            ? null
            : String(entry.value),
      };
    }
  }

  return normalized;
}

function publishToWindow(
  flags: Record<string, FlagValue>,
  identity: string,
  source: FlagEvaluationSource
): void {
  if (typeof window === 'undefined') return;
  window.__flags = flags;
  window.__statewitnessIdentity = identity;
  window.__statewitnessSource = source;
}

export function TargetFlagsProvider({ children }: { children: ReactNode }) {
  const envKey = (import.meta.env.VITE_FLAGSMITH_ENV_KEY ?? '').trim();
  const source: FlagEvaluationSource = envKey.length > 0 ? 'flagsmith' : 'simulated';

  const [identity, setIdentity] = useState<string>(() => readIdentityFromUrl());
  const [flags, setFlags] = useState<Record<string, FlagValue>>(() =>
    getSimulatedDefaultsForIdentity(readIdentityFromUrl())
  );
  const [loading, setLoading] = useState<boolean>(source === 'flagsmith');
  const [error, setError] = useState<string | null>(null);
  const initializedRef = useRef(false);

  // Keep identity synced with browser back/forward URL navigation
  useEffect(() => {
    const onPopState = () => {
      setIdentity(readIdentityFromUrl());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Publish observed flags onto window.__flags whenever state changes
  useEffect(() => {
    publishToWindow(flags, identity, source);
  }, [flags, identity, source]);

  // Evaluate flags via real Flagsmith SDK (identify) or labeled local simulated fallback
  useEffect(() => {
    if (source === 'simulated') {
      const simulated = getSimulatedDefaultsForIdentity(identity);
      setFlags(simulated);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    const syncLiveFlags = () => {
      if (cancelled) return;
      const liveFlags = normalizeFlagsmithFlags();
      setFlags(liveFlags);
      publishToWindow(liveFlags, identity, 'flagsmith');
      setLoading(false);
    };

    if (!initializedRef.current) {
      initializedRef.current = true;
      flagsmith
        .init({
          environmentID: envKey,
          identity,
          cacheFlags: false,
          defaultFlags: {
            new_checkout: { enabled: false, value: null },
            pro_export: { enabled: false, value: null },
            promo_banner: { enabled: false, value: null },
          },
          onChange: () => {
            syncLiveFlags();
          },
        })
        .then(() => {
          syncLiveFlags();
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setError(
            err instanceof Error
              ? err.message
              : 'Failed to load Flagsmith flags for this identity.'
          );
          setLoading(false);
        });
    } else {
      flagsmith
        .identify(identity)
        .then(() => {
          syncLiveFlags();
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setError(
            err instanceof Error
              ? err.message
              : `Failed to identify "${identity}" in Flagsmith.`
          );
          setLoading(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [envKey, identity, source]);

  const switchIdentity = useCallback((nextIdentity: string) => {
    const clean = nextIdentity.trim() || 'free_tier_user';
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('identity', clean);
      window.history.pushState({}, '', url.toString());
    }
    setIdentity(clean);
  }, []);

  const setSimulatedFlag = useCallback(
    (flagName: TargetFlagName, enabled: boolean) => {
      if (source !== 'simulated') return;
      setFlags((prev) => ({
        ...prev,
        [flagName]: {
          ...(prev[flagName] ?? { enabled: false, value: null }),
          enabled,
        },
      }));
    },
    [source]
  );

  const getFlagEnabled = useCallback(
    (flagName: TargetFlagName): boolean => Boolean(flags[flagName]?.enabled),
    [flags]
  );

  const value = useMemo<TargetFlagsContextValue>(
    () => ({
      identity,
      flags,
      source,
      loading,
      error,
      switchIdentity,
      setSimulatedFlag,
      getFlagEnabled,
    }),
    [identity, flags, source, loading, error, switchIdentity, setSimulatedFlag, getFlagEnabled]
  );

  return (
    <TargetFlagsContext.Provider value={value}>
      {children}
    </TargetFlagsContext.Provider>
  );
}

export function useTargetFlags(): TargetFlagsContextValue {
  const ctx = useContext(TargetFlagsContext);
  if (!ctx) {
    throw new Error('useTargetFlags must be used within TargetFlagsProvider');
  }
  return ctx;
}
