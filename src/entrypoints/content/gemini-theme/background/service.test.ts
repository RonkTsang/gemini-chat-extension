import { beforeEach, describe, expect, it, vi } from 'vitest'
import { THEME_BACKGROUND_VERSION, type ThemeBackgroundSettings } from './types'

const {
  mockGet,
  mockPut,
  mockDelete,
  mockGetStored,
  mockSetStored,
  mockApplyStyle,
  mockClearStyle,
  mockApplyWelcomeGreetingStyle,
  mockClearWelcomeGreetingStyle,
  mockResolveWelcomeGreetingReadabilitySettings,
  mockTrackSupportFeatureUsage,
} = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockPut: vi.fn(),
  mockDelete: vi.fn(),
  mockGetStored: vi.fn(),
  mockSetStored: vi.fn(),
  mockApplyStyle: vi.fn(),
  mockClearStyle: vi.fn(),
  mockApplyWelcomeGreetingStyle: vi.fn(),
  mockClearWelcomeGreetingStyle: vi.fn(),
  mockResolveWelcomeGreetingReadabilitySettings: vi.fn(),
  mockTrackSupportFeatureUsage: vi.fn(),
}))

vi.mock('@/data/db', () => ({
  db: {
    theme_assets: {
      get: mockGet,
      put: mockPut,
      delete: mockDelete,
    },
  },
}))

vi.mock('#imports', () => ({
  storage: {
    defineItem: () => ({
      getValue: mockGetStored,
      setValue: mockSetStored,
    }),
  },
}))

vi.mock('@/services/supportPolicy', () => ({
  trackSupportFeatureUsage: mockTrackSupportFeatureUsage,
}))

vi.mock('./storage', () => ({
  getStoredThemeBackgroundSettings: mockGetStored,
  setStoredThemeBackgroundSettings: mockSetStored,
}))

vi.mock('./styleController', () => ({
  applyThemeBackgroundStyle: mockApplyStyle,
  clearThemeBackgroundStyle: mockClearStyle,
}))

vi.mock('./welcome-greeting', () => ({
  applyWelcomeGreetingReadabilityFromState: mockApplyWelcomeGreetingStyle,
  clearWelcomeGreetingReadabilityStyle: mockClearWelcomeGreetingStyle,
  resolveWelcomeGreetingReadabilitySettings: mockResolveWelcomeGreetingReadabilitySettings,
  __resetWelcomeGreetingReadabilityServiceForTests: vi.fn(),
}))

import {
  __resetThemeBackgroundServiceForTests,
  getThemeBackgroundSettings,
  removeThemeBackground,
  resolveThemeBackgroundPreviewUrl,
  ThemeBackgroundError,
  uploadThemeBackground,
  validateThemeBackgroundFile,
} from './service'
import {
  BACKGROUND_FILE_SIZE_LIMIT,
  BACKGROUND_IMAGE_PIXEL_LIMIT,
} from './types'

function createSettings(overrides: Partial<ThemeBackgroundSettings> = {}): ThemeBackgroundSettings {
  return {
    version: THEME_BACKGROUND_VERSION,
    backgroundImageEnabled: false,
    backgroundBlurPx: 5,
    backgroundImagePosition: 'center',
    messageGlassEnabled: false,
    messageGlassTransparency: 40,
    messageGlassLightTransparency: 40,
    messageGlassDarkTransparency: 90,
    messageGlassBackgroundVisibility: 5,
    messageGlassBlurPx: 20,
    inputAreaTransparency: 40,
    messageGlassTransparencyCustomized: false,
    messageGlassLightTransparencyCustomized: false,
    messageGlassDarkTransparencyCustomized: false,
    messageGlassBackgroundVisibilityCustomized: false,
    messageGlassBlurCustomized: false,
    sidebarScrimEnabled: true,
    sidebarScrimIntensity: 20,
    chatTextLightColor: null,
    chatTextDarkColor: null,
    welcomeGreetingReadabilityMode: 'auto',
    welcomeGreetingResolved: 'default',
    welcomeGreetingResolvedAssetId: null,
    imageRef: { kind: 'none' },
    updatedAt: '2026-02-20T00:00:00.000Z',
    ...overrides,
  }
}

describe('theme background service', () => {
  const createObjectURLMock = vi.fn()
  const revokeObjectURLMock = vi.fn()

  beforeEach(() => {
    mockGet.mockReset()
    mockPut.mockReset()
    mockDelete.mockReset()
    mockGetStored.mockReset()
    mockSetStored.mockReset()
    mockApplyStyle.mockReset()
    mockClearStyle.mockReset()
    mockApplyWelcomeGreetingStyle.mockReset()
    mockClearWelcomeGreetingStyle.mockReset()
    mockResolveWelcomeGreetingReadabilitySettings.mockReset()
    mockGetStored.mockResolvedValue(createSettings())
    mockSetStored.mockImplementation(async (next) => next)
    mockResolveWelcomeGreetingReadabilitySettings.mockImplementation(
      async ({ settings }) => settings,
    )

    createObjectURLMock.mockReset()
    revokeObjectURLMock.mockReset()

    Object.defineProperty(URL, 'createObjectURL', {
      value: createObjectURLMock,
      configurable: true,
      writable: true,
    })
    Object.defineProperty(URL, 'revokeObjectURL', {
      value: revokeObjectURLMock,
      configurable: true,
      writable: true,
    })
    class MockImage {
      naturalWidth = 1920
      naturalHeight = 1080
      onload: null | ((event: Event) => void) = null
      onerror: null | ((event: Event) => void) = null

      set src(_: string) {
        this.onload?.(new Event('load'))
      }
    }
    Object.defineProperty(globalThis, 'Image', {
      value: MockImage,
      configurable: true,
      writable: true,
    })

    mockTrackSupportFeatureUsage.mockReset()
    mockTrackSupportFeatureUsage.mockResolvedValue(false)
    __resetThemeBackgroundServiceForTests()
    revokeObjectURLMock.mockClear()
  })

  it('validates file type and size', () => {
    const invalidType = new File(['x'], 'a.gif', { type: 'image/gif' })
    expect(() => validateThemeBackgroundFile(invalidType)).toThrow(ThemeBackgroundError)

    const oversized = new File(
      [new Uint8Array(BACKGROUND_FILE_SIZE_LIMIT + 1)],
      'a.png',
      { type: 'image/png' },
    )
    expect(() => validateThemeBackgroundFile(oversized)).toThrow(ThemeBackgroundError)

    const valid = new File(['ok'], 'a.avif', { type: 'image/avif' })
    expect(() => validateThemeBackgroundFile(valid)).not.toThrow()
  })

  it('rejects images above the pixel limit before persisting them', async () => {
    class OversizedImage {
      naturalWidth = 4_001
      naturalHeight = Math.ceil(BACKGROUND_IMAGE_PIXEL_LIMIT / 4_001)
      onload: null | ((event: Event) => void) = null
      onerror: null | ((event: Event) => void) = null

      set src(_: string) {
        this.onload?.(new Event('load'))
      }
    }
    Object.defineProperty(globalThis, 'Image', {
      value: OversizedImage,
      configurable: true,
      writable: true,
    })

    await expect(
      uploadThemeBackground(new File(['image'], 'large.avif', { type: 'image/avif' })),
    ).rejects.toMatchObject({ code: 'image-too-many-pixels' })

    expect(mockPut).not.toHaveBeenCalled()
  })

  it('accepts 8K images within the pixel limit', async () => {
    class EightKImage {
      naturalWidth = 7_680
      naturalHeight = 4_320
      onload: null | ((event: Event) => void) = null
      onerror: null | ((event: Event) => void) = null

      set src(_: string) {
        this.onload?.(new Event('load'))
      }
    }
    Object.defineProperty(globalThis, 'Image', {
      value: EightKImage,
      configurable: true,
      writable: true,
    })
    mockGet.mockImplementation(async (assetId: string) => ({
      id: assetId,
      feature: 'background-image',
      mimeType: 'image/avif',
      size: 5,
      blob: new Blob(['image'], { type: 'image/avif' }),
      createdAt: '2026-02-20T00:00:00.000Z',
      updatedAt: '2026-02-20T00:00:00.000Z',
    }))

    const result = await uploadThemeBackground(
      new File(['image'], 'wallpaper.avif', { type: 'image/avif' }),
    )

    expect(result.settings.backgroundImageEnabled).toBe(true)
    expect(mockPut).toHaveBeenCalledOnce()
  })

  it('repairs settings when referenced asset is missing', async () => {
    mockGetStored.mockResolvedValue(
      createSettings({
        backgroundImageEnabled: true,
        imageRef: { kind: 'asset', assetId: 'missing-id' },
      }),
    )
    mockGet.mockResolvedValue(undefined)
    mockSetStored.mockImplementation(async (next) => next)

    const result = await getThemeBackgroundSettings()

    expect(result.imageRef).toEqual({ kind: 'none' })
    expect(result.backgroundImageEnabled).toBe(false)
    expect(mockSetStored).toHaveBeenCalledTimes(1)
  })

  it('reuses object URL for same asset and revokes when switching asset', async () => {
    mockGet.mockImplementation(async (assetId: string) => {
      if (assetId === 'asset-1') {
        return {
          id: 'asset-1',
          feature: 'background-image',
          mimeType: 'image/png',
          size: 10,
          blob: new Blob(['1'], { type: 'image/png' }),
          createdAt: '2026-02-20T00:00:00.000Z',
          updatedAt: '2026-02-20T00:00:00.000Z',
        }
      }
      if (assetId === 'asset-2') {
        return {
          id: 'asset-2',
          feature: 'background-image',
          mimeType: 'image/png',
          size: 10,
          blob: new Blob(['2'], { type: 'image/png' }),
          createdAt: '2026-02-20T00:00:00.000Z',
          updatedAt: '2026-02-20T00:00:00.000Z',
        }
      }
      return undefined
    })
    createObjectURLMock
      .mockReturnValueOnce('blob:asset-1')
      .mockReturnValueOnce('blob:asset-2')

    const first = await resolveThemeBackgroundPreviewUrl(
      createSettings({
        backgroundImageEnabled: true,
        imageRef: { kind: 'asset', assetId: 'asset-1' },
      }),
    )
    const second = await resolveThemeBackgroundPreviewUrl(
      createSettings({
        backgroundImageEnabled: true,
        imageRef: { kind: 'asset', assetId: 'asset-1' },
      }),
    )
    const third = await resolveThemeBackgroundPreviewUrl(
      createSettings({
        backgroundImageEnabled: true,
        imageRef: { kind: 'asset', assetId: 'asset-2' },
      }),
    )

    expect(first).toBe('blob:asset-1')
    expect(second).toBe('blob:asset-1')
    expect(third).toBe('blob:asset-2')
    expect(createObjectURLMock).toHaveBeenCalledTimes(2)
    expect(revokeObjectURLMock).toHaveBeenCalledWith('blob:asset-1')
  })

  it('coalesces concurrent object URL resolution for the same asset', async () => {
    let resolveAsset: ((asset: {
      id: string
      feature: 'background-image'
      mimeType: 'image/png'
      size: number
      blob: Blob
      createdAt: string
      updatedAt: string
    }) => void) | undefined
    mockGet.mockImplementation(() => new Promise((resolve) => {
      resolveAsset = resolve
    }))
    createObjectURLMock.mockReturnValue('blob:shared-asset')
    const settings = createSettings({
      backgroundImageEnabled: true,
      imageRef: { kind: 'asset', assetId: 'shared-asset' },
    })

    const first = resolveThemeBackgroundPreviewUrl(settings)
    const second = resolveThemeBackgroundPreviewUrl(settings)

    expect(mockGet).toHaveBeenCalledOnce()
    resolveAsset?.({
      id: 'shared-asset',
      feature: 'background-image',
      mimeType: 'image/png',
      size: 10,
      blob: new Blob(['shared'], { type: 'image/png' }),
      createdAt: '2026-02-20T00:00:00.000Z',
      updatedAt: '2026-02-20T00:00:00.000Z',
    })

    await expect(Promise.all([first, second])).resolves.toEqual([
      'blob:shared-asset',
      'blob:shared-asset',
    ])
    expect(createObjectURLMock).toHaveBeenCalledOnce()
    expect(revokeObjectURLMock).not.toHaveBeenCalledWith('blob:shared-asset')
  })

  it('does not rollback new asset when deleting old asset fails', async () => {
    let objectUrlCounter = 0
    createObjectURLMock.mockImplementation(() => `blob:test-${++objectUrlCounter}`)

    mockGetStored.mockResolvedValue(
      createSettings({
        backgroundImageEnabled: true,
        imageRef: { kind: 'asset', assetId: 'old-asset' },
      }),
    )
    mockGet.mockImplementation(async (assetId: string) => ({
      id: assetId,
      feature: 'background-image',
      mimeType: 'image/png',
      size: 10,
      blob: new Blob([assetId], { type: 'image/png' }),
      createdAt: '2026-02-20T00:00:00.000Z',
      updatedAt: '2026-02-20T00:00:00.000Z',
    }))
    mockDelete.mockImplementation(async (assetId: string) => {
      if (assetId === 'old-asset') {
        throw new Error('failed to delete old asset')
      }
    })

    const result = await uploadThemeBackground(
      new File(['new-image'], 'new.png', { type: 'image/png' }),
    )

    expect(result.settings.imageRef.kind).toBe('asset')
    expect(result.settings.backgroundImageEnabled).toBe(true)
    if (result.settings.imageRef.kind === 'asset') {
      expect(mockDelete).not.toHaveBeenCalledWith(result.settings.imageRef.assetId)
    }
    expect(mockDelete).toHaveBeenCalledWith('old-asset')
    expect(mockTrackSupportFeatureUsage).toHaveBeenCalledExactlyOnceWith('theme')
  })

  it('lets the storage listener use the displayed preview before upload finishes', async () => {
    const file = new File(['image'], 'wallpaper.png', { type: 'image/png' })
    const previewUrl = 'blob:bloom-preview'
    const onAdopted = vi.fn()
    mockPut.mockImplementation(async (asset) => {
      mockGet.mockResolvedValue(asset)
    })
    mockSetStored.mockImplementationOnce(async (next: ThemeBackgroundSettings) => {
      await expect(resolveThemeBackgroundPreviewUrl(next)).resolves.toBe(previewUrl)
      mockGetStored.mockResolvedValue(next)
      return next
    })

    const result = await uploadThemeBackground(file, { dimensions: {} }, {
      url: previewUrl,
      onAdopted,
    })

    expect(result.resolvedBackgroundUrl).toBe(previewUrl)
    expect(mockApplyStyle).toHaveBeenCalledWith(result)
    expect(onAdopted).toHaveBeenCalledOnce()
    expect(createObjectURLMock).not.toHaveBeenCalled()
    expect(revokeObjectURLMock).not.toHaveBeenCalledWith(previewUrl)

    await removeThemeBackground()

    expect(revokeObjectURLMock).toHaveBeenCalledExactlyOnceWith(previewUrl)
    expect(mockTrackSupportFeatureUsage).toHaveBeenCalledExactlyOnceWith('theme')
  })

  it('rolls back new asset when persisting settings fails', async () => {
    let objectUrlCounter = 0
    createObjectURLMock.mockImplementation(() => `blob:test-${++objectUrlCounter}`)

    mockSetStored.mockRejectedValueOnce(new Error('persist failed'))
    const onAdopted = vi.fn()

    await expect(
      uploadThemeBackground(
        new File(['new-image'], 'new.png', { type: 'image/png' }),
        { dimensions: {} },
        { url: 'blob:bloom-preview', onAdopted },
      ),
    ).rejects.toThrow('persist failed')

    const insertedAsset = mockPut.mock.calls[0]?.[0] as { id?: string } | undefined
    expect(insertedAsset?.id).toBeTruthy()
    expect(mockDelete).toHaveBeenCalledWith(insertedAsset?.id)
    expect(onAdopted).not.toHaveBeenCalled()
    expect(revokeObjectURLMock).not.toHaveBeenCalledWith('blob:bloom-preview')
  })
})
