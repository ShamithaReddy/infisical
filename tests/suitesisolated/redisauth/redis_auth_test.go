package redisauth_test

import (
	"testing"

	"github.com/Infisical/infisical/tests/fixture"
	"github.com/Infisical/infisical/tests/fixture/secretmanager"
	"github.com/Infisical/infisical/tests/harness"
	"github.com/stretchr/testify/require"
)

func TestRedis_PasswordFromEnv(t *testing.T) {
	h := harness.From(t)

	t.Run("should return the secret a signed-up admin created when the password comes from REDIS_PASSWORD", func(t *testing.T) {
		// Setup
		tn := h.NewTenant(t)
		proj := fixture.NewProject(t, tn, fixture.WithProjectType("secret-manager"))

		// Action
		secretmanager.CreateSecret(t, proj, "dev", "DB_URL", "postgres://db")

		// Assert
		require.Equal(t, "postgres://db", secretmanager.GetSecret(t, proj, "dev", "DB_URL").Value)
	})
}
