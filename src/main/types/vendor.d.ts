declare module 'ffmpeg-static' {
  const value: string | null
  export default value
}

declare module 'ffplay-static' {
  const value:
    | string
    | {
        default?: string | null
      }
    | null
  export default value
}
