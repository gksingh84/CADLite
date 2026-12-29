import {
  AcDbArc,
  AcDbBlockReference,
  AcDbCircle,
  AcDbDimension,
  AcDbEllipse,
  AcDbHatch,
  AcDbLine,
  AcDbMText,
  AcDbPolyline,
  AcDbSpline,
  AcDbText,
  type AcDbEntity
} from '@mlightcad/data-model'
import type { EntityPropertyEntry, SelectedEntityInfo } from '../../shared/types'
import { formatCoord } from '../geometry-operations'

export function extractEntityInfo(entity: AcDbEntity, units = 'mm'): SelectedEntityInfo {
  const type = entity.dxfTypeName || entity.type || 'UNKNOWN'
  const layer = entity.layer || '0'
  const colorObj = entity.color
  const color = colorObj?.isByLayer
    ? 'ByLayer'
    : colorObj?.isByBlock
      ? 'ByBlock'
      : colorObj?.colorIndex !== undefined
        ? `ACI ${colorObj.colorIndex}`
        : String(colorObj ?? 'ByLayer')
  const lineType = entity.lineType || 'ByLayer'
  const lineWeight =
    entity.lineWeight !== undefined ? `${entity.lineWeight}` : 'ByLayer'

  const properties: EntityPropertyEntry[] = [
    { group: 'General', label: 'Handle / ID', value: entity.objectId },
    { group: 'General', label: 'Entity Type', value: type },
    { group: 'General', label: 'Layer', value: layer },
    { group: 'Display', label: 'Colour', value: color },
    { group: 'Display', label: 'Line Type', value: lineType },
    { group: 'Display', label: 'Lineweight', value: lineWeight }
  ]

  let coordinates = '—'
  let length: string | undefined
  let radius: string | undefined
  let area: string | undefined
  let textContent: string | undefined

  if (entity instanceof AcDbLine) {
    coordinates = `(${formatCoord(entity.startPoint.x)}, ${formatCoord(entity.startPoint.y)}) → (${formatCoord(entity.endPoint.x)}, ${formatCoord(entity.endPoint.y)})`
    const len = Math.hypot(
      entity.endPoint.x - entity.startPoint.x,
      entity.endPoint.y - entity.startPoint.y,
      entity.endPoint.z - entity.startPoint.z
    )
    length = `${formatCoord(len)} ${units}`
    properties.push(
      { group: 'Geometry', label: 'Start Point', value: `${formatCoord(entity.startPoint.x)}, ${formatCoord(entity.startPoint.y)}, ${formatCoord(entity.startPoint.z)}` },
      { group: 'Geometry', label: 'End Point', value: `${formatCoord(entity.endPoint.x)}, ${formatCoord(entity.endPoint.y)}, ${formatCoord(entity.endPoint.z)}` },
      { group: 'Geometry', label: 'Length', value: length }
    )
  } else if (entity instanceof AcDbCircle) {
    coordinates = `Center (${formatCoord(entity.center.x)}, ${formatCoord(entity.center.y)})`
    radius = `${formatCoord(entity.radius)} ${units}`
    area = `${formatCoord(Math.PI * entity.radius * entity.radius)} ${units}²`
    properties.push(
      { group: 'Geometry', label: 'Center', value: `${formatCoord(entity.center.x)}, ${formatCoord(entity.center.y)}, ${formatCoord(entity.center.z)}` },
      { group: 'Geometry', label: 'Radius', value: radius },
      { group: 'Geometry', label: 'Diameter', value: `${formatCoord(entity.radius * 2)} ${units}` },
      { group: 'Geometry', label: 'Area', value: area }
    )
  } else if (entity instanceof AcDbArc) {
    coordinates = `Center (${formatCoord(entity.center.x)}, ${formatCoord(entity.center.y)})`
    radius = `${formatCoord(entity.radius)} ${units}`
    properties.push(
      { group: 'Geometry', label: 'Center', value: `${formatCoord(entity.center.x)}, ${formatCoord(entity.center.y)}` },
      { group: 'Geometry', label: 'Radius', value: radius },
      { group: 'Geometry', label: 'Start Angle', value: `${formatCoord((entity.startAngle * 180) / Math.PI, 1)}°` },
      { group: 'Geometry', label: 'End Angle', value: `${formatCoord((entity.endAngle * 180) / Math.PI, 1)}°` }
    )
  } else if (entity instanceof AcDbEllipse) {
    coordinates = `Center (${formatCoord(entity.center.x)}, ${formatCoord(entity.center.y)})`
    properties.push(
      { group: 'Geometry', label: 'Center', value: `${formatCoord(entity.center.x)}, ${formatCoord(entity.center.y)}` },
      { group: 'Geometry', label: 'Major Radius', value: `${formatCoord(entity.majorAxisRadius)} ${units}` },
      { group: 'Geometry', label: 'Minor Radius', value: `${formatCoord(entity.minorAxisRadius)} ${units}` }
    )
  } else if (entity instanceof AcDbPolyline) {
    const verts = entity.numberOfVertices
    const first = verts > 0 ? entity.getPoint2dAt(0) : null
    let totalLen = 0
    for (let i = 0; i < verts - 1; i++) {
      const a = entity.getPoint2dAt(i)
      const b = entity.getPoint2dAt(i + 1)
      totalLen += Math.hypot(b.x - a.x, b.y - a.y)
    }
    if (entity.closed && verts > 2) {
      const last = entity.getPoint2dAt(verts - 1)
      const start = entity.getPoint2dAt(0)
      totalLen += Math.hypot(start.x - last.x, start.y - last.y)
    }
    coordinates = first ? `${verts} vertices (start ${formatCoord(first.x)}, ${formatCoord(first.y)})` : `${verts} vertices`
    length = `${formatCoord(totalLen)} ${units}`
    properties.push(
      { group: 'Geometry', label: 'Vertices', value: String(verts) },
      { group: 'Geometry', label: 'Closed', value: entity.closed ? 'Yes' : 'No' },
      { group: 'Geometry', label: 'Length', value: length }
    )
    if (entity.closed) {
      area = `${formatCoord(Math.abs(entity.area))} ${units}²`
      properties.push({ group: 'Geometry', label: 'Area', value: area })
    }
  } else if (entity instanceof AcDbSpline) {
    coordinates = `Spline (${entity.closed ? 'Closed' : 'Open'})`
    properties.push({ group: 'Geometry', label: 'Closed', value: entity.closed ? 'Yes' : 'No' })
  } else if (entity instanceof AcDbText) {
    coordinates = `(${formatCoord(entity.position.x)}, ${formatCoord(entity.position.y)})`
    textContent = entity.textString
    properties.push(
      { group: 'Geometry', label: 'Position', value: `${formatCoord(entity.position.x)}, ${formatCoord(entity.position.y)}` },
      { group: 'Content', label: 'Text', value: textContent },
      { group: 'Content', label: 'Height', value: `${formatCoord(entity.height)} ${units}` }
    )
  } else if (entity instanceof AcDbMText) {
    coordinates = `(${formatCoord(entity.location.x)}, ${formatCoord(entity.location.y)})`
    textContent = entity.contents
    properties.push(
      { group: 'Geometry', label: 'Location', value: `${formatCoord(entity.location.x)}, ${formatCoord(entity.location.y)}` },
      { group: 'Content', label: 'MText', value: textContent },
      { group: 'Content', label: 'Height', value: `${formatCoord(entity.height)} ${units}` }
    )
  } else if (entity instanceof AcDbBlockReference) {
    coordinates = `Insert (${formatCoord(entity.position.x)}, ${formatCoord(entity.position.y)})`
    properties.push(
      { group: 'Content', label: 'Block Name', value: entity.blockName || '—' },
      { group: 'Geometry', label: 'Insert Point', value: `${formatCoord(entity.position.x)}, ${formatCoord(entity.position.y)}` },
      { group: 'Geometry', label: 'Scale', value: `${formatCoord(entity.scaleFactors.x, 3)}, ${formatCoord(entity.scaleFactors.y, 3)}` }
    )
  } else if (entity instanceof AcDbHatch) {
    properties.push({ group: 'Content', label: 'Pattern', value: entity.patternName || 'SOLID' })
  } else if (entity instanceof AcDbDimension) {
    if (typeof entity.measurement === 'number' && Number.isFinite(entity.measurement)) {
      length = `${formatCoord(entity.measurement)} ${units}`
      properties.push({ group: 'Geometry', label: 'Measurement', value: length })
    }
    if (entity.dimensionText) {
      textContent = entity.dimensionText
      properties.push({ group: 'Content', label: 'Text Override', value: entity.dimensionText })
    }
    if (entity.dimensionStyleName) {
      properties.push({ group: 'Display', label: 'Dim Style', value: entity.dimensionStyleName })
    }
  }

  // Fallback extents readout for any entity type (incl. Dimensions, Leaders, Unknown)
  if (coordinates === '—') {
    try {
      const box = entity.geometricExtents
      if (box && !box.isEmpty()) {
        coordinates = `(${formatCoord(box.min.x)}, ${formatCoord(box.min.y)}) → (${formatCoord(box.max.x)}, ${formatCoord(box.max.y)})`
        properties.push({ group: 'Geometry', label: 'Extents', value: coordinates })
      }
    } catch {
      // Ignore if entity has no computable extents
    }
  }

  return {
    objectId: entity.objectId,
    type,
    layer,
    color,
    lineType,
    lineWeight,
    coordinates,
    length,
    radius,
    area,
    textContent,
    properties
  }
}
