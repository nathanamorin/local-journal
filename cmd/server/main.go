// Command server runs local-journal: a self-hosted journal and current-notes
// app with one SQLite database per SSO user.
//
// Configuration (environment variables):
//
//	JOURNAL_DATA_DIR          default /data
//	JOURNAL_ADDR              default :8080
//	JOURNAL_IDLE_CLOSE        default 15m; close a user's database after this long unused
//	JOURNAL_USER_INFO_URL     optional OIDC userinfo endpoint, for the user's name/picture
//	JOURNAL_PICTURE_URL       optional profile picture URL template ({sub} = user ID)
//	JOURNAL_DEV_USER          local development only: user ID to assume when the SSO header is absent
//	JOURNAL_LOG_LEVEL         debug, info (default), warn, error
//	TZ                        time zone for "today" when a client doesn't send one
package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
	_ "time/tzdata" // the distroless image has no zoneinfo; honor TZ anyway

	"github.com/nathanamorin/local-journal/internal/api"
	"github.com/nathanamorin/local-journal/internal/identity"
	"github.com/nathanamorin/local-journal/internal/store"
	"github.com/nathanamorin/local-journal/web"
)

func env(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

func main() {
	var level slog.Level
	if err := level.UnmarshalText([]byte(env("JOURNAL_LOG_LEVEL", "info"))); err != nil {
		level = slog.LevelInfo
	}
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: level})))
	if err := run(); err != nil {
		slog.Error("fatal", "err", err)
		os.Exit(1)
	}
}

func run() error {
	idle, err := time.ParseDuration(env("JOURNAL_IDLE_CLOSE", "15m"))
	if err != nil {
		return err
	}
	stores, err := store.NewManager(env("JOURNAL_DATA_DIR", "/data"), idle)
	if err != nil {
		return err
	}

	cfg := api.Config{
		DevUser:         os.Getenv("JOURNAL_DEV_USER"),
		PictureTemplate: os.Getenv("JOURNAL_PICTURE_URL"),
		Location:        time.Local,
	}
	if cfg.DevUser != "" {
		slog.Warn("JOURNAL_DEV_USER is set: requests without an SSO header are treated as this user. Never use this in a deployment.", "user", cfg.DevUser)
	}
	if u := os.Getenv("JOURNAL_USER_INFO_URL"); u != "" {
		cfg.Profiles = identity.NewProfileFetcher(u)
	}

	e := api.New(cfg, stores, web.FS())

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	go stores.Run(ctx)

	srv := &http.Server{
		Addr:              env("JOURNAL_ADDR", ":8080"),
		Handler:           e,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       time.Minute,
		WriteTimeout:      time.Minute,
		IdleTimeout:       2 * time.Minute,
	}
	errCh := make(chan error, 1)
	go func() {
		slog.Info("listening", "addr", srv.Addr)
		errCh <- srv.ListenAndServe()
	}()

	select {
	case err := <-errCh:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	case <-ctx.Done():
	}
	slog.Info("shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	err = srv.Shutdown(shutdownCtx)
	stores.CloseAll() // checkpoint & close every open database before exit
	return err
}
