export interface BuildIdentity {revision:string;releaseVersion:string;backendVersion:string;frontendVersion:string;buildKind:'candidate'|'development'}
export function resolveBuildIdentity(options:{manifest:{release?:unknown;backend?:unknown};frontendVersion:unknown;env?:Record<string,string|undefined>;gitRevision?:()=>string}):BuildIdentity;
export function identityMarker(identity:BuildIdentity):string;
