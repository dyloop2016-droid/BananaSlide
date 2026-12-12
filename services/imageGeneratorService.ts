import { GenerationSettings } from "../types";

export interface ImageGenerator {
  generateImage(
    settings: GenerationSettings,
    slideContent: string,
    slideImage: string | null
  ): Promise<string>;
  
  generateVariations(
    settings: GenerationSettings,
    slideContent: string,
    slideImage: string | null,
    count: number
  ): Promise<string[]>;

  // 单页设计：自由提示词 + 0~N 张参考图
  generateFromPrompt(
    settings: GenerationSettings,
    prompt: string,
    images: string[]
  ): Promise<string>;
}
