// Lets `tsc -p orca` resolve `.svelte` imports; esbuild-svelte compiles the components themselves.
declare module '*.svelte' {
  import type { Component } from 'svelte'
  const component: Component<Record<string, unknown>>
  export default component
}
