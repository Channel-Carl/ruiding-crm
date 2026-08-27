/// <reference types="vite/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<object, object, unknown>;
  export default component;
}

export {};

declare module 'vue-router' {
  interface RouteMeta {
    public?: boolean;
    auth?: boolean;
    admin?: boolean;
    module?: string | string[];
  }
}

declare module 'vue-router' {
  interface RouteMeta {
    public?: boolean;
    auth?: boolean;
    admin?: boolean;
    module?: string | string[];
  }
}
