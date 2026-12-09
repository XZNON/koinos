/** True in the Forge Custom UI build (`vite build --mode forge`); a literal, so Vite drops dead branches. */
export const isForge: boolean = import.meta.env.MODE === 'forge';
