export interface SkillView {
    name: string;
    description: string | null;
    source: string;
    path: string;
    /** 用户自己的(可改可删 )还是扩展包的(只读 )*/
    mine: boolean;
}
