package redisauth_test

import (
	"testing"

	"github.com/Infisical/infisical/tests/harness"
)

// redisPassword is the only credential the package's Redis accepts. The instance gets it from REDIS_PASSWORD, while
// its REDIS_URL carries no credentials.
const redisPassword = "harness-redis-password"

func TestMain(m *testing.M) {
	harness.Main(m, harness.Isolated,
		harness.WithRedisPassword(redisPassword),
		harness.WithInfisicalEnv("REDIS_PASSWORD", redisPassword),
	)
}
