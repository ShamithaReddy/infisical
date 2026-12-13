import { EventEmitter } from "node:events";

import { Cluster, type Redis } from "ioredis";

import { logger } from "@app/lib/logger";

import {
  attachConnectionLogging,
  buildRedisFromConfig,
  createThrottledRedisErrorLogger,
  TRedisConfigKeys
} from "./redis";

vi.mock("@app/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn() } }));

const refused = () => Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:6379"), { code: "ECONNREFUSED" });
const loggedLine = (call: number) => vi.mocked(logger.error).mock.calls[call]?.[1] as unknown;

describe("createThrottledRedisErrorLogger", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(logger.error).mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("callers sharing a logger share one limit per error key, and their fields are logged", () => {
    const { log } = createThrottledRedisErrorLogger("queue-workers", "Queue worker error");
    log(refused(), undefined, { queue: "audit-log" });
    log(refused(), undefined, { queue: "secret-sync" });
    log(refused(), undefined, { queue: "audit-log" });
    expect(logger.error).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(10_000);
    log(refused(), undefined, { queue: "secret-sync" });
    expect(logger.error).toHaveBeenCalledTimes(2);
    expect(loggedLine(1)).toBe(
      "Queue worker error [client=queue-workers] [error=ECONNREFUSED] [suppressedCount=2] [queue=secret-sync] [message=connect ECONNREFUSED 10.0.0.1:6379]"
    );
  });

  test("attachConnectionLogging keeps its connection error line", () => {
    const client = new EventEmitter() as unknown as Redis;
    attachConnectionLogging(client, "main");
    client.emit("error", refused());
    expect(loggedLine(0)).toBe(
      "Redis connection error [client=main] [error=ECONNREFUSED] [suppressedCount=0] [message=connect ECONNREFUSED 10.0.0.1:6379]"
    );
  });
});

describe("buildRedisFromConfig credentials", () => {
  // Port 1 refuses at once, so building a client never reaches a real Redis.
  const host = "127.0.0.1:1";
  const clients: Array<Redis | Cluster> = [];

  const credentialsOf = (cfg: TRedisConfigKeys) => {
    const client = buildRedisFromConfig(cfg, "test");
    clients.push(client);
    const options = client instanceof Cluster ? client.options.redisOptions : client.options;
    return { username: options?.username, password: options?.password, tls: options?.tls };
  };

  afterEach(() => {
    clients.splice(0).forEach((client) => client.disconnect());
  });

  test.each([
    {
      name: "a URL without credentials takes REDIS_PASSWORD",
      cfg: { REDIS_URL: `redis://${host}`, REDIS_PASSWORD: "env-pass" },
      expected: { username: null, password: "env-pass" }
    },
    {
      name: "a URL without credentials takes an ACL user and password",
      cfg: { REDIS_URL: `redis://${host}`, REDIS_USERNAME: "infisical", REDIS_PASSWORD: "env-pass" },
      expected: { username: "infisical", password: "env-pass" }
    },
    {
      name: "a URL without credentials passes REDIS_USERNAME alone through, as Sentinel and Cluster do",
      cfg: { REDIS_URL: `redis://${host}`, REDIS_USERNAME: "infisical" },
      expected: { username: "infisical", password: null }
    },
    {
      name: "a password in the URL wins over REDIS_USERNAME and REDIS_PASSWORD",
      cfg: { REDIS_URL: `redis://:url-pass@${host}`, REDIS_USERNAME: "infisical", REDIS_PASSWORD: "env-pass" },
      expected: { username: "", password: "url-pass" }
    },
    {
      name: "a user and password in the URL win, decoded",
      cfg: { REDIS_URL: `redis://url-user:p%40ss@${host}`, REDIS_USERNAME: "infisical", REDIS_PASSWORD: "env-pass" },
      expected: { username: "url-user", password: "p@ss" }
    },
    {
      name: "a URL with only a user keeps every credential from the URL",
      cfg: { REDIS_URL: `redis://url-user@${host}`, REDIS_PASSWORD: "env-pass" },
      expected: { username: "url-user", password: "" }
    },
    {
      name: "neither set sends no credentials",
      cfg: { REDIS_URL: `redis://${host}` },
      expected: { username: null, password: null }
    }
  ])("$name", ({ cfg, expected }) => {
    expect(credentialsOf(cfg)).toMatchObject(expected);
  });

  test("a rediss:// URL keeps TLS on and takes REDIS_PASSWORD", () => {
    expect(credentialsOf({ REDIS_URL: `rediss://${host}`, REDIS_PASSWORD: "env-pass" })).toMatchObject({
      password: "env-pass",
      tls: true
    });
  });

  test("empty credentials are falsy, so ioredis sends no AUTH", () => {
    const { username, password } = credentialsOf({
      REDIS_URL: `redis://${host}`,
      REDIS_USERNAME: "",
      REDIS_PASSWORD: ""
    });
    expect(username || password).toBeFalsy();
  });

  test("a read replica built from the primary URL keeps the env credentials", () => {
    const replicaUrl = new URL(`redis://${host}`);
    replicaUrl.port = "2";
    expect(
      credentialsOf({ REDIS_URL: replicaUrl.toString(), REDIS_USERNAME: "infisical", REDIS_PASSWORD: "env-pass" })
    ).toMatchObject({ username: "infisical", password: "env-pass" });
  });

  test("Sentinel nodes still take REDIS_USERNAME and REDIS_PASSWORD", () => {
    expect(
      credentialsOf({
        REDIS_SENTINEL_HOSTS: [{ host: "127.0.0.1", port: 1 }],
        REDIS_SENTINEL_MASTER_NAME: "mymaster",
        REDIS_USERNAME: "infisical",
        REDIS_PASSWORD: "env-pass"
      })
    ).toMatchObject({ username: "infisical", password: "env-pass" });
  });

  test("Cluster nodes still take REDIS_USERNAME and REDIS_PASSWORD", () => {
    expect(
      credentialsOf({
        REDIS_CLUSTER_HOSTS: [{ host: "127.0.0.1", port: 1 }],
        REDIS_USERNAME: "infisical",
        REDIS_PASSWORD: "env-pass"
      })
    ).toMatchObject({ username: "infisical", password: "env-pass" });
  });
});
