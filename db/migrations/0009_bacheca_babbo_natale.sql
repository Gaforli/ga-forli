CREATE TABLE secret_santa_wishlist (
  id serial PRIMARY KEY,
  event_id integer NOT NULL REFERENCES secret_santa_events(id) ON DELETE CASCADE,
  participant_id integer NOT NULL REFERENCES secret_santa_participants(id) ON DELETE CASCADE,
  likes text NOT NULL,
  cannot_receive text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT secret_santa_wishlist_participant_unique UNIQUE (event_id, participant_id)
);
CREATE INDEX secret_santa_wishlist_event_idx ON secret_santa_wishlist (event_id, created_at);

-- La bacheca passa soltanto dal server: nessun accesso pubblico diretto via PostgREST.
ALTER TABLE secret_santa_wishlist ENABLE ROW LEVEL SECURITY;
