import { toRaw } from 'vue';

// Pinia getters are read-only computed refs in Vue 3, so jest.spyOn() can't replace
// one. Swaps a getter that returns a function for a spy, for the life of the store.
export function spyOnGetter(store: object, name: string): jest.Mock {
  const spy = jest.fn();
  Object.defineProperty(toRaw(store)[name], 'value', { get: () => spy, configurable: true });
  return spy;
}
