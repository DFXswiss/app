import { createContext, type RefObject } from 'react';

// Layout supplies Scan's home entry keys only while its glass scope is active.
export const GlassDesignContext = createContext<RefObject<Set<string>> | null>(null);
