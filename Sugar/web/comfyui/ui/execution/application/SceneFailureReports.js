/** Keep the hot path constant per failure, including when every scene has a different cause. */
class RunFailures {
    total;
    id;
    scenes;
    causes = new Map();
    seen = new Set();
    submission = null;
    needsDisplay = false;
    /** Index scene titles and authored positions once, on the first failure. */
    constructor(run, total) {
        this.total = total;
        this.id = run.id;
        this.scenes = new Map(run.scenes.map((scene) => [scene.key, scene]));
    }
    /** Count failed executions separately from unconfirmed submissions. */
    get failed() {
        return this.seen.size;
    }
}
/** Publish changes to one report per Generate press, never one notification per node or job. */
export class SceneFailureReports {
    publish;
    #open = new Map();
    #choices = new Map();
    /** Let the view update the same control without recreating it or stealing focus. */
    constructor(publish) {
        this.publish = publish;
    }
    /** A selected scene still belongs to a script containing all its siblings. */
    planned(run, total) {
        if (total !== run.scenes.length)
            this.#remember(run.id, total);
    }
    /** A refusal can follow successful submissions whose execution may still fail. */
    stopped(member, confirmed, total, problem) {
        const report = this.#report(member.run, total);
        if (!report)
            return;
        if (report.submission) {
            if (report.needsDisplay)
                this.#show(report);
            return;
        }
        report.submission = {
            ...problem,
            confirmed,
            title: member.key ? (report.scenes.get(member.key)?.title ?? '') : '',
        };
        this.#show(report);
    }
    /** Group matching diagnostics without discarding the exact job, title or traceback. */
    failed({ run, key }, job, problem) {
        const report = this.#report(run, run.scenes.length);
        if (!report)
            return;
        if (report.seen.has(key)) {
            if (report.needsDisplay)
                this.#show(report);
            return;
        }
        report.seen.add(key);
        const identity = JSON.stringify([problem.node, problem.kind, problem.message]);
        const cause = report.causes.get(identity) ?? { problem, entries: [] };
        const scene = report.scenes.get(key);
        cause.entries.push({
            title: scene?.title ?? key,
            order: scene?.order ?? Number.MAX_SAFE_INTEGER,
            job,
            trace: problem.trace,
        });
        report.causes.set(identity, cause);
        this.#show(report);
    }
    /** A replay must still reach the host fallback if the previous display attempt threw. */
    #show(report) {
        report.needsDisplay = true;
        this.publish(report);
        report.needsDisplay = false;
    }
    /** Release details immediately while remembering the person's choice for this run. */
    dismiss(report) {
        const current = this.#open.get(report.id);
        if (!current || current !== report)
            return;
        this.#open.delete(report.id);
        this.#remember(current.id, 'dismissed');
    }
    /** Release all remaining records with their execution runtime. */
    dispose() {
        this.#open.clear();
        this.#choices.clear();
    }
    /** Only retain recent decisions, without keeping the run's scenes or diagnostics alive. */
    #remember(id, choice) {
        this.#choices.delete(id);
        this.#choices.set(id, choice);
        if (this.#choices.size > 512) {
            const oldest = this.#choices.keys().next().value;
            if (oldest !== undefined)
                this.#choices.delete(oldest);
        }
    }
    /** Join restored copies by run ID, never by title or by the active workflow. */
    #report(run, total) {
        const choice = this.#choices.get(run.id);
        if (choice === 'dismissed')
            return null;
        let report = this.#open.get(run.id);
        if (!report) {
            report = new RunFailures(run, choice ?? total);
            this.#open.set(run.id, report);
        }
        return report;
    }
}
