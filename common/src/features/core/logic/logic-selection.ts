import type { LogicSelection } from "./logic.js";

type SelectionOptions<Value> = Pick<LogicSelection<Value>, "track" | "equals">;

type ExplicitOptions<Value> = Pick<SelectionOptions<Value>, "equals">;

type InputReaders<State, Inputs extends unknown[]> = {
  [Index in keyof Inputs]: (state: Readonly<State>) => Inputs[Index];
};

export function createSelect<State extends object>(
  source: LogicSelection<unknown>["source"] & {
    readonly state: Readonly<State>;
  },
) {
  function select<Value>(
    compute: (state: Readonly<State>) => Value,
    options?: SelectionOptions<Value> & { keyed?: false },
  ): LogicSelection<Value>;
  function select<Key extends PropertyKey, Value>(
    compute: (state: Readonly<State>, key: Key) => Value,
    options: SelectionOptions<Value> & { keyed: true },
  ): (key: Key) => LogicSelection<Value>;
  function select<Input, Value>(
    input: (state: Readonly<State>) => Input,
    project: (input: Input) => Value,
    options?: ExplicitOptions<Value>,
  ): LogicSelection<Value>;
  function select<Inputs extends unknown[], Value>(
    inputs: readonly [...InputReaders<State, Inputs>],
    project: (...inputs: Inputs) => Value,
    options?: ExplicitOptions<Value>,
  ): LogicSelection<Value>;
  function select<Key extends PropertyKey, Input, Value>(
    input: (state: Readonly<State>, key: Key) => Input,
    project: (input: Input) => Value,
    options: ExplicitOptions<Value> & { keyed: true },
  ): (key: Key) => LogicSelection<Value>;
  function select<Key extends PropertyKey, Value>(
    read:
      | ((state: Readonly<State>, key: Key) => unknown)
      | readonly ((state: Readonly<State>) => unknown)[],
    projectOrOptions:
      | ((...inputs: unknown[]) => Value)
      | (SelectionOptions<Value> & { keyed?: boolean }) = {},
    options: ExplicitOptions<Value> & { keyed?: boolean } = {},
  ): LogicSelection<Value> | ((key: Key) => LogicSelection<Value>) {
    if (typeof projectOrOptions === "function") {
      const project = projectOrOptions;
      const { equals = Object.is } = options;
      if (typeof read !== "function") {
        return {
          source,
          inputs: () => read.map((input) => input(source.state)),
          project,
          equals,
        };
      }
      if (options.keyed) {
        const family = {};
        return (key: Key) => ({
          source,
          family,
          key,
          inputs: () => [read(source.state, key)],
          project,
          equals,
        });
      }
      const input = read as (state: Readonly<State>) => unknown;
      return { source, inputs: () => [input(source.state)], project, equals };
    }

    const { track = false, equals = Object.is, keyed } = projectOrOptions;
    if (keyed) {
      const family = {};
      const compute = read as (state: Readonly<State>, key: Key) => Value;
      return (key: Key): LogicSelection<Value> => ({
        source,
        family,
        key,
        track,
        equals,
        compute: (observe) =>
          compute(observe ? observe(source.state) : source.state, key),
      });
    }
    const compute = read as (state: Readonly<State>) => Value;
    return {
      source,
      track,
      equals,
      compute: (observe) =>
        compute(observe ? observe(source.state) : source.state),
    };
  }

  return select;
}
