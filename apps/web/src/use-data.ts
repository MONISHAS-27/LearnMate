import { useEffect, useState } from 'react';
import { api, ApiError } from './api';

export function useData<T>(path: string | null) {
  const [state, setState] = useState<{ path: string | null; data?: T; error?: string; errorStatus?: number }>({ path });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!path) return;
    let active = true;
    api<T>(path).then(
      (data) => { if (active) setState({ path, data }); },
      (error: Error) => {
        if (active) setState({ path, error: error.message, errorStatus: error instanceof ApiError ? error.status : undefined });
      },
    );
    return () => { active = false; };
  }, [path, version]);
  return {
    ...(state.path === path ? state : { path }),
    retry: () => { setState({ path }); setVersion((value) => value + 1); },
    update: (data: T) => setState({ path, data }),
  };
}
