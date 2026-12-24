import { SETTING_LIMITS, type Settings } from "../../../shared/types.ts";
import { updateSettings } from "../game.ts";

export function GameSettings({ settings, canEdit }: { settings: Settings; canEdit: boolean }) {
  return (
    <section className="panel" aria-labelledby="settings-title">
      <h2 id="settings-title" className="text-xl font-semibold">
        Game settings
      </h2>
      {canEdit ? (
        <div className="mt-4 grid gap-4">
          <Choice
            legend="Rounds"
            name="rounds"
            options={SETTING_LIMITS.rounds}
            value={settings.rounds}
            onChange={(rounds) => updateSettings({ rounds })}
          />
          <Choice
            legend="Seconds per song"
            name="clipSeconds"
            options={SETTING_LIMITS.clipSeconds}
            value={settings.clipSeconds}
            onChange={(clipSeconds) => updateSettings({ clipSeconds })}
          />
          <label className="flex min-h-11 cursor-pointer items-center gap-3">
            <input
              type="checkbox"
              className="check"
              checked={settings.showSong}
              onChange={(e) => updateSettings({ showSong: e.target.checked })}
            />
            Show the song while guessing
          </label>
        </div>
      ) : (
        <p className="mt-2 leading-snug text-muted">
          {settings.rounds} rounds, {settings.clipSeconds} seconds per song.{" "}
          {settings.showSong ? "You'll see the song while you guess." : "The song stays hidden until the answer."}
        </p>
      )}
    </section>
  );
}

function Choice(props: { legend: string; name: string; options: readonly number[]; value: number; onChange: (n: number) => void }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2">{props.legend}</legend>
      <div className="grid grid-cols-4 gap-1 rounded-full bg-raised p-1">
        {props.options.map((n) => (
          <label
            key={n}
            className="relative grid min-h-11 cursor-pointer place-items-center rounded-full font-semibold text-muted hover:text-text has-checked:bg-text has-checked:text-on-color has-focus-visible:outline-3 has-focus-visible:outline-offset-3 has-focus-visible:outline-text"
          >
            <input
              type="radio"
              name={props.name}
              className="absolute inset-0 cursor-pointer appearance-none focus-visible:outline-none"
              checked={props.value === n}
              onChange={() => props.onChange(n)}
            />
            {n}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
