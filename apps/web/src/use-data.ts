import { useEffect, useState } from 'react';
import { api } from './api';

export function useData<T>(path: string) {
  const [state, setState] = useState<{ path: string; data?: T; error?: string }>({ path });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    api<T>(path).then(
      (data) => { if (active) setState({ path, data }); },
      (error: Error) => { if (active) setState({ path, error: error.message }); },
    );
    return () => { active = false; };
  }, [path, version]);
  return {
    ...(state.path === path ? state : { path }),
    retry: () => { setState({ path }); setVersion((value) => value + 1); },
    update: (data: T) => setState({ path, data }),
  };
}
