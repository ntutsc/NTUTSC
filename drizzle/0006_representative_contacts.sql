CREATE TABLE `representative_contacts` (
 `email` text PRIMARY KEY NOT NULL,
 `revision` integer DEFAULT 1 NOT NULL,
 `data` text NOT NULL,
 `updated` text NOT NULL
);
