import type { Context } from '@deepseek-ai/cordis';
declare module '@deepseek-ai/dsh-client-ui-slots' {
    interface SlotMap {
        'conversation.session.header.actions': {
            kind: 'list';
            scope: 'session';
            owner: {
                children?: never;
            };
        };
    }
}
export declare const inject: string[];
/** Mount independent views; every registration is released on plugin unload. */
export declare function apply(ctx: Context): void;
